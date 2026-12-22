import { pass, report } from './review-fixtures.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as state from '../state.js';
import { gameProfileText } from '../game-profile-text.js';
import { browserEnvironment } from './browser-fixtures.mjs';
import { reportDatabase } from './report-store-fixtures.mjs';
import { createPrivateInterceptor, withSetupGate } from '../private-host.js';
import { choiceResolutionInstructions, freezeChoiceResolution } from '../choice-resolution.js';

// Loads the real extension entry point. Only SillyTavern/DOM services are doubles.
async function host(initialSettings = {}, environment, initialMetadata) {
    const blackboard = { simulationFidelity: 'ultra', functionTool: true, autoInjectPrompt: true, historyRollback: true, ...initialSettings };
    return hostWithSettings({ blackboard }, environment, initialMetadata);
}

async function hostWithSettings(extensionSettings, environment = browserEnvironment({indexedDB:reportDatabase()}), initialMetadata = null) {
    const handlers = new Map(), tools = new Map(), prompts = new Map(), errors = [];
    const saves = { chat: 0, metadata: 0 };
    const names = ['GENERATE_BEFORE_COMBINE_PROMPTS','MESSAGE_SENT','CHAT_CHANGED','MESSAGE_DELETED','MESSAGE_SWIPED','GENERATION_STARTED','GENERATION_STOPPED','GENERATE_AFTER_DATA','MESSAGE_RECEIVED','TOOL_CALLS_PERFORMED'];
    const ctx = {
        chat: [], chatId:'Test campaign', characterId:0, characters:[{avatar:'hero.png'}], chatMetadata: structuredClone(initialMetadata ?? { variables: {} }),
        extensionSettings: structuredClone(extensionSettings),
        eventTypes: Object.fromEntries(names.map(n => [n, n])),
        eventSource: {
            on: (event, f) => { const list = handlers.get(event) || []; list.push(f); handlers.set(event, list); },
            removeListener: (event, f) => handlers.set(event,(handlers.get(event)||[]).filter(handler=>handler!==f)),
        },
        registerFunctionTool: t => tools.set(t.name, t), unregisterFunctionTool: name => tools.delete(name),
        setExtensionPrompt: (key, value) => prompts.set(key, value),
        saveChatDebounced() { saves.chat++; },
        saveMetadataDebounced() { saves.metadata++; },
        saveSettingsDebounced() {},
    };
    // Stock SillyTavern creates a variable container on a local GET.
    ctx.variables = { local: { get: k => (ctx.chatMetadata.variables ??= {})[k], set: (k, v) => { ctx.chatMetadata.variables ??= {}; ctx.chatMetadata.variables[k] = v; } } };
    let initialize, privateRunner, privateOptions;
    const notices = [], exported = [], blobs = new Map();
    const jq = new Proxy({}, { get: (_, key) => key === 'length' ? 1 : key === 'val' ? (...args) => args.length ? jq : '' : () => jq });
    const elements = new Map();
    function $(selector) {
        if (selector && typeof selector === 'object' && selector.uiElement) return selector;
        if (typeof selector !== 'string' || !selector.startsWith('#')) return jq;
        if (!elements.has(selector)) {
            let value, text;
            const properties = new Map();
            const events = new Map();
            const element = new Proxy({}, { get: (_,key) => {
                if(key==='uiElement')return true;
                if(key==='length')return 1;
                if(key==='val')return (...args)=>args.length ? (value=args[0],element) : value;
                if(key==='text')return (...args)=>args.length ? (text=args[0],element) : text;
                if(key==='css')return (name,...args)=>args.length ? (properties.set('css:'+name,args[0]),element) : properties.get('css:'+name);
                if(key==='prop')return (name,...args)=>args.length ? (properties.set(name,args[0]),element) : properties.get(name);
                if(key==='on')return (event,handler)=>{events.set(event,handler);return element;};
                if(key==='trigger')return event=>{for(const [name,handler] of events)if(name.split(/\s+/).some(token=>token.split('.')[0]===event))handler.call(element);};
                return ()=>element;
            }});
            elements.set(selector,element);
        }
        return elements.get(selector);
    }
    const sandbox = vm.createContext({ ...environment, SillyTavern: { getContext: () => ctx },
        jQuery: f => { initialize = f; }, $, document: { getElementById: () => null,
            createElement: () => ({click() { exported.push(blobs.get(this.href)); }}),
        }, Blob, URL:{createObjectURL:blob=>{const key='blob:test-'+blobs.size;blobs.set(key,blob);return key;},revokeObjectURL:key=>blobs.delete(key)},
        console: { log() {}, debug() {}, warn() {}, error: (...args) => errors.push(args) },
        toastr: { info:message=>notices.push(message), success() {}, warning: message => notices.push(message), error:message=>notices.push(message), clear() {} }, structuredClone, setTimeout, clearTimeout, confirm: () => true,
    });
    const stubClass = { fromProps: props => props };
    const stubs = {
        registerBlackboardPrivateRunner: (callback, options) => { privateRunner = callback; privateOptions = options; },
        renderExtensionTemplateAsync: async () => '<div></div>', POPUP_TYPE: {}, POPUP_RESULT: {}, Popup: class {},
        SlashCommand: stubClass, ARGUMENT_TYPE: { STRING: 'string' }, SlashCommandArgument: stubClass,
        SlashCommandNamedArgument: stubClass, commonEnumProviders: {}, SlashCommandParser: { commands: {}, addCommandObject() {} },
        getCurrentUserHandle: () => ctx.account ?? 'tester',
    };
    const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
    const dynamicImport = async specifier => {
        const mod = await linker(specifier);
        if (mod.status === 'unlinked') await mod.link(linker);
        if (mod.status === 'linked') await mod.evaluate();
        return mod;
    };
    const entry = new vm.SourceTextModule(source, { context: sandbox, importModuleDynamically: dynamicImport });
    const cache = new Map();
    async function linker(specifier) {
        if (cache.has(specifier)) return cache.get(specifier);
        if (['./choice-resolution.js', './dice-engine.js', './dice-panel.js', './game-system-registry.js', './game-profile-text.js', './prompts/game-profile-bundles.js', './quality-source.js', './campaign-layers.js', './prompts/campaign-bundle.js', './campaign-settings.js', './board-drafts.js', './board-source.js', './inspector.js', './panel-workspace.js', './dashboard.js', './capabilities.js', './private-modes.js', './private-runner.js', './private-report-store.js', './transaction.js', './review.js', './issue-ledger.js', './tool-journal.js', './dice.js', './prompts/ultra.js', './game-profiles.js', './prompts/system-bundles.js', './turn-instructions.js', './background-instructions.js', './preset-compatibility.js', './narration-validation.js', './setup-gate.js', './simulation-connection-ui.js', './simulation-connection-secrets.js'].includes(specifier)) {
            const mod = new vm.SourceTextModule(await readFile(new URL('../' + specifier.slice(2), import.meta.url), 'utf8'), { context: sandbox, importModuleDynamically: dynamicImport });
            // Let the entry module link the shared dependency graph atomically.
            // Recursively calling link here races on modules reached by several imports.
            cache.set(specifier, mod); return mod;
        }
        const obj = specifier === './state.js' ? state : stubs;
        const mod = new vm.SyntheticModule(Object.keys(obj), function () { for (const [k, v] of Object.entries(obj)) this.setExport(k, v); }, { context: sandbox });
        cache.set(specifier, mod); return mod;
    }
    await entry.link(linker);
    await entry.evaluate();
    await initialize();
    assert.deepEqual(errors, [], 'The real entry point must initialize without swallowed errors.');
    return { ctx, tools, prompts, notices, exported, saves, setup: privateOptions.setup,
        clearReport:()=>cache.get('./private-runner.js').namespace.clearPrivateReport(),
        exportReport:()=>cache.get('./private-runner.js').namespace.downloadPrivateReport(),
        failPrivate: (...args) => privateOptions.onFailure(...args), ui: $, imageCommands: stubs.SlashCommandParser.commands, getReport: () => cache.get('./private-runner.js').namespace.getPrivateReport(), runPrivate: (...args) => privateRunner(...args), api: entry.namespace, emit: async (name, ...args) => { for (const f of handlers.get(name) || []) await f(...args); } };
}

for (const [name, extensionSettings] of [['missing', {}], ['empty', { blackboard: {} }]]) {
    test(`fresh installation with ${name} saved settings leaves ordinary chats untouched`, async () => {
        const h = await hostWithSettings(extensionSettings, undefined, { unrelated: true });
        assert.equal(h.ui('#blackboard_function_tool').prop('checked'), false);
        assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'), false);
        assert.deepEqual([...h.tools.keys()], []);
        assert.equal(h.prompts.get('blackboard_system_prompt'), '');
        assert.equal(h.prompts.get('blackboard_bg_prompt'), '');
        assert.equal(h.api.getBlackboard(), '');
        h.api.getBlackboardMonitorStatus();
        h.ctx.chat.push({ is_user: false, mes: 'An ordinary greeting.' });
        await h.emit('CHAT_CHANGED');
        await user(h, 'Hello.');
        h.ctx.chat.push({ is_user: false, mes: 'An ordinary reply.' });
        await h.emit('MESSAGE_RECEIVED', 2);
        await h.emit('GENERATE_BEFORE_COMBINE_PROMPTS');
        assert.deepEqual(h.ctx.chatMetadata, { unrelated: true });
        assert.ok(h.ctx.chat.every(message => message.extra === undefined));
        assert.deepEqual(h.saves, { chat: 0, metadata: 0 });
    });
}

test('ordinary generation bypasses Blackboard setup when simulation is off', async () => {
    const h = await hostWithSettings({});
    h.ctx.mainApi = 'textgenerationwebui';
    const failures = [];
    const intercept = withSetupGate(async () => {}, {
        ...h.setup,
        getContext: () => h.ctx,
        isKeySavePending: () => false,
        showPanel: () => assert.fail('An inactive chat must not open the setup panel'),
    }, error => failures.push(error));
    await intercept(h.ctx.chat, 8000, () => assert.fail('An inactive chat must not abort native generation'), 'normal');
    assert.deepEqual(failures, []);
});

test('saved activation choices survive upgrades and omitted legacy settings keep their earlier defaults', async () => {
    const legacy = await hostWithSettings({ blackboard: { customPrompt: 'Existing instructions.' } });
    assert.equal(legacy.ui('#blackboard_function_tool').prop('checked'), true);
    assert.equal(legacy.ui('#blackboard_auto_scene_background').prop('checked'), true);
    assert.equal(legacy.ui('#blackboard_custom_prompt').val(), 'Existing instructions.');

    const metadata = {
        blackboard_settings: { version: 1, enabled: true, values: { functionTool: false, autoSceneBackground: true } },
    };
    const h = await hostWithSettings({ blackboard: { functionTool: true, autoSceneBackground: false } }, undefined, metadata);
    await h.emit('CHAT_CHANGED');
    assert.deepEqual(h.ctx.chatMetadata, metadata);
    assert.deepEqual(h.saves, { chat: 0, metadata: 0 });
    assert.equal(h.ui('#blackboard_settings_scope').val(), 'chat');
    assert.equal(h.tools.has('UpdateBlackboard'), false);
    assert.equal(h.tools.has('SetSceneBackground'), true);
    await switchCampaign(h, { chatId: 'Global campaign', chat: [], chatMetadata: {} });
    assert.equal(h.ui('#blackboard_settings_scope').val(), 'global');
    assert.equal(h.tools.has('UpdateBlackboard'), true);
    assert.equal(h.tools.has('SetSceneBackground'), false);
});

test('a fresh installation can enable simulation for one chat before enabling the global setting', async () => {
    const h = await hostWithSettings({});
    selectSettingsScope(h, 'chat');
    h.ui('#blackboard_function_tool').prop('checked', true).trigger('change');
    const enabledChat = campaignState(h);
    assert.equal(h.tools.has('UpdateBlackboard'), true);
    assert.equal(h.ctx.extensionSettings.blackboard.functionTool, false);

    await switchCampaign(h, { chatId: 'Ordinary chat', chat: [], chatMetadata: {} });
    assert.equal(h.tools.has('UpdateBlackboard'), false);
    await user(h, 'An ordinary message.');
    assert.equal(h.ctx.chat.at(-1).extra, undefined);
    await switchCampaign(h, enabledChat);
    assert.equal(h.tools.has('UpdateBlackboard'), true);
    await user(h, 'A simulated turn.');
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_snapshot, '');

    selectSettingsScope(h, 'global');
    h.ui('#blackboard_function_tool').prop('checked', true).trigger('change');
    await switchCampaign(h, { chatId: 'Inherit enabled global', chat: [], chatMetadata: {} });
    assert.equal(h.tools.has('UpdateBlackboard'), true);
    assert.equal(h.tools.has('SetSceneBackground'), false);
});

test('inactive simulation leaves old snapshots and unrelated tool messages untouched, even with backgrounds enabled', async () => {
    const board = '[SCENE #room]\nCurrent room.';
    const old = { is_user: false, mes: 'Earlier reply.' };
    state.writeSnapshot(old, '[SCENE #hall]\nEarlier hall.', { version: 1, turn: 0, ages: {}, baseline: '' });
    const h = await hostWithSettings({ blackboard: { functionTool: false, autoSceneBackground: true } }, undefined, {
        variables: { world_blackboard: board },
    });
    const otherTool = { is_system: true, mes: 'Another extension still owns this.', extra: {
        tool_invocations: [{ name: 'OtherTool', parameters: '{}', result: 'done' }],
    } };
    h.ctx.chat.push(old);
    const originalChat = structuredClone(h.ctx.chat);
    const originalMetadata = structuredClone(h.ctx.chatMetadata);
    await h.emit('CHAT_CHANGED');
    await h.emit('MESSAGE_SWIPED', 0);
    await h.emit('MESSAGE_DELETED');
    await h.emit('GENERATION_STARTED', 'regenerate', {}, false);
    h.ctx.chat.push(otherTool);
    const originalTool = structuredClone(otherTool);
    await h.emit('TOOL_CALLS_PERFORMED');
    assert.deepEqual(h.ctx.chat, [...originalChat, originalTool]);
    assert.deepEqual(h.ctx.chatMetadata, originalMetadata);
    assert.deepEqual(h.saves, { chat: 0, metadata: 0 });
    assert.equal(h.tools.has('SetSceneBackground'), true);
});

test('registered built-in dice need no D&D Dice and preserve external tool ownership', async () => {
    const h = await host({ autoSceneBackground: false });
    assert.equal(h.tools.has('RollTheDice'), false);
    const own = h.tools.get('RollBlackboardDice');
    assert.ok(own);
    const receipt = JSON.parse(await own.action({ formula: '1d1+5', mode: 'advantage' }));
    assert.equal(receipt.source, 'simulation-blackboard');
    assert.equal(receipt.total, 6);
    assert.equal(receipt.groups[0].dice.length, 2);
    assert.equal(receipt.groups[0].dice.filter(d => d.kept).length, 1);
    const error = JSON.parse(await own.action({ formula: 'not a formula' }));
    assert.equal(error.status, 'error');assert.equal(error.rolled, false);
    const external = { name: 'RollTheDice', marker: 'another extension owns this' };
    h.tools.set('RollTheDice', external);
    h.ui('#blackboard_function_tool').prop('checked', false).trigger('change');
    assert.equal(h.tools.has('RollBlackboardDice'), false);
    assert.equal(h.tools.get('RollTheDice'), external);
    assert.equal(JSON.parse(await own.action({formula:'1d1'})).rolled, false);
    h.ui('#blackboard_function_tool').prop('checked', true).trigger('change');
    assert.ok(h.tools.has('RollBlackboardDice'));assert.equal(h.tools.get('RollTheDice'), external);
});

for (const privateReview of [false, true]) test(`background checkbox gates real prompt and tool independently of private mode (${privateReview})`, async () => {
    const h = await host({ privateReview, executionModeVersion:1, autoSceneBackground:false, customBackgroundPrompt:'CUSTOM_BACKGROUND_SENTINEL' });
    const settings = h.ctx.extensionSettings.blackboard;
    const quality = h.prompts.get('blackboard_system_prompt');
    assert.equal(h.tools.has('SetSceneBackground'),false);
    assert.equal(h.prompts.get('blackboard_bg_prompt'),'');
    assert.equal(h.api.getActiveBackgroundSystemPrompt(),'');
    assert.doesNotMatch(quality,/SetSceneBackground|DYNAMIC SCENE VISUALIZATION/);
    assert.match(h.ui('#blackboard_background_status').text(),/Disabled/);
    h.ui('#blackboard_auto_scene_background').prop('checked',true).trigger('change');
    const oldAction = h.tools.get('SetSceneBackground').action;
    assert.match(h.prompts.get('blackboard_bg_prompt'),/CUSTOM_BACKGROUND_SENTINEL/);
    assert.match(h.prompts.get('blackboard_bg_prompt'),privateReview ? /BACKGROUND EXECUTION — PRIVATE/ : /BACKGROUND EXECUTION — STANDARD/);
    assert.equal(h.prompts.get('blackboard_system_prompt'),quality);
    h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
    assert.equal(settings.customBackgroundPrompt,'CUSTOM_BACKGROUND_SENTINEL');
    assert.equal(settings.privateReview,privateReview);
    assert.equal(h.tools.has('SetSceneBackground'),false);
    assert.equal(h.prompts.get('blackboard_bg_prompt'),'');
    h.imageCommands.imagine={callback:()=>assert.fail('A stale tool action cannot generate images while disabled')};
    const receipt=JSON.parse(await oldAction({prompt:'View'}));
    assert.equal(receipt.status,'notice');
    assert.match(receipt.message,/disabled/);
});

test('background mode instructions and UI track private mode and prompt injection', async () => {
    const h=await host({privateReview:false,executionModeVersion:1,autoSceneBackground:true});
    assert.match(h.prompts.get('blackboard_bg_prompt'),/BACKGROUND EXECUTION — STANDARD/);
    h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
    assert.match(h.prompts.get('blackboard_bg_prompt'),/BACKGROUND EXECUTION — PRIVATE/);
    assert.match(h.ui('#blackboard_background_status').text(),/private turn/);
    h.ui('#blackboard_auto_inject_prompt').prop('checked',false).trigger('change');
    assert.equal(h.prompts.get('blackboard_bg_prompt'),'');
    assert.match(h.ui('#blackboard_background_status').text(),/Auto-injection is disabled/);
    h.ui('#blackboard_auto_inject_prompt').prop('checked',true).trigger('change');
    assert.match(h.prompts.get('blackboard_bg_prompt'),/BACKGROUND EXECUTION — PRIVATE/);
});

test('ordinary background execution confirms success, reports missing generator, and respects disable during generation', async () => {
    const h=await host({privateReview:false,executionModeVersion:1});
    assert.equal(JSON.parse(await h.api.executeSetSceneBackground('View')).status,'notice');
    h.imageCommands.imagine={callback:async args=>{assert.equal(args.quiet,'true');return '/user/images/mock.png';}};
    const good=JSON.parse(await h.api.executeSetSceneBackground('View'));
    assert.equal(good.status,'success'); assert.equal(h.ui('#bg1').css('background-image'),'url("/user/images/mock.png")');
    h.imageCommands.imagine.callback=async()=>{
        h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
        return '/user/images/not-applied.png';
    };
    assert.equal(JSON.parse(await h.api.executeSetSceneBackground('View')).status,'notice');
    assert.equal(h.ui('#bg1').css('background-image'),'url("/user/images/mock.png")');
});

test('registered private runner excludes disabled tool and cannot execute an unsolicited call', async () => {
    const h=await host({autoSceneBackground:false}); h.api.setBlackboard(privateBoard); await user(h);
    let first=true;
    const result=await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],
        invoke:()=>assert.fail('Background must never be executed'),request:async(messages,allowed)=>{
            const p=privatePayload(messages);assert.ok(!allowed.includes('SetSceneBackground'));
            if(p.phase==='review')return pass(p);
            if(first){first=false;return {calls:[{name:'SetSceneBackground',arguments:{prompt:'Unsolicited'}}]};}
            assert.equal(p.receipts[0].result.status,'error');return {text:'You wait.'};
        }});
    result.commit();h.ctx.chat.push({is_user:false,mes:'You wait.'});await result.afterSave();
    assert.equal(h.getReport().background.status,'disabled');
    assert.equal(h.getReport().backgroundRequests.length,0);
    assert.match(h.ctx.chat.at(-1).mes,/disabled in settings/);
});

test('queued private image is skipped if backgrounds are disabled before afterSave', async () => {
    const h=await host();h.api.setBlackboard(privateBoard);await user(h);let first=true;
    const result=await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],
        invoke:()=>assert.fail('Deferred disabled request must not execute'),request:async messages=>{
            const p=privatePayload(messages);if(p.phase==='review')return pass(p);
            if(first){first=false;return {calls:[{name:'SetSceneBackground',arguments:{prompt:'View'}}]};}
            return {text:'You enter.'};
        }});
    assert.equal(h.getReport().background.status,'queued');
    result.commit();h.ctx.chat.push({is_user:false,mes:'You enter.'});
    h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
    await result.afterSave();assert.equal(h.getReport().background.status,'disabled');
});

const sheet = '[ENTITIES #hero]\nHP 20/20; monk level 3.';

for(const id of ['coc7e','pf2e','gurps4e','cyberpunk_red','vtm5e','swade']) test(`${id}: native selector reaches prompt, tools, progression and isolated chat preferences`,async()=>{
    const h=await host({privateReview:true,privateReviewMode:'light',executionModeVersion:1,qualitySeparationVersion:1});
    selectSettingsScope(h,'chat');
    h.api.setBlackboard(privateBoard);
    const original=h.api.getBlackboard();
    h.ui('#blackboard_game_system').val(id).trigger('change');
    assert.equal(h.ctx.chatMetadata.blackboard_settings.values.gameSystem,id);
    assert.equal(h.ctx.extensionSettings.blackboard.gameSystem,'dnd5e');
    assert.equal(h.api.getBlackboard(),original,'Choosing mechanics cannot convert the saved campaign.');
    h.api.setBlackboard(original+'\n[MISC #character_progression]\nExisting campaign advancement.');
    const tool=h.tools.get('UpdateBlackboard');
    assert.doesNotMatch(tool.description,/totals are computed/);
    assert.doesNotMatch(tool.parameters.properties.content.description,/base_xp|proficiency_bonus/);
    assert.match(h.api.getBlackboardMonitorStatus(),/no automatic game-specific calculations/);
    assert.ok(h.ui('#blackboard_game_profile_preview').val().includes('GAME PROFILE CONTRACT'));
    assert.ok(h.prompts.get('blackboard_system_prompt').includes(h.ui('#blackboard_game_profile_preview').val().trim()));
    await user(h,'Wait.');
    const response=await update(h,'[MISC #character_progression]\nSystem-specific progress preserved.');
    assert.equal(response.status,'success');
    await completeReportTurn(h,'The system-specific turn is complete.');
    assert.equal(h.getReport().gameSystem,id);
    assert.equal(h.getReport().campaignLayers.gameProfile.id,id);
    assert.equal(h.getReport().requests,3);
    selectSettingsScope(h,'global');assert.equal(h.ui('#blackboard_game_system').val(),'dnd5e');
    selectSettingsScope(h,'chat');assert.equal(h.ui('#blackboard_game_system').val(),id);
    h.ui('#blackboard_game_system').val('unknown_future_profile').trigger('change');
    assert.equal(h.ctx.chatMetadata.blackboard_settings.values.gameSystem,id);
    assert.equal(h.ui('#blackboard_game_system').val(),id);
});

test('universal profile reaches live prompt, tool schema, monitor, updates and snapshots', async () => {
    const h = await host({gameSystem:'universal'});
    const prompt=h.prompts.get('blackboard_system_prompt');
    assert.match(prompt,/GAME SYSTEM PROFILE — UNIVERSAL/);
    assert.doesNotMatch(prompt,/5e-2014|base_xp|proficiency_bonus|six seconds/);
    const tool=h.tools.get('UpdateBlackboard');
    assert.doesNotMatch(tool.description,/totals are computed/);
    assert.doesNotMatch(tool.parameters.properties.content.description,/base_xp|computed by/);
    const original='[MISC #character_progression]\nApprentice mechanic; learned soldering.';
    h.api.setBlackboard(original); await user(h);
    const result=await update(h,'[MISC #character_progression]\nMechanic; learned circuit repair.');
    assert.equal(result.status,'success');
    assert.equal(h.ctx.chat[0].extra.blackboard_snapshot,original);
    assert.match(h.api.getBlackboard(),/circuit repair/);
    assert.doesNotMatch(h.api.getBlackboardMonitorStatus(),/eligible level|proficiency \+/);
});

test('game-system selector changes prompt and tools without resetting quality, custom text or board', async () => {
    const h=await host();
    h.api.setBlackboard('[SCENE #room]\nExisting canon.');
    const original=h.api.getBlackboard();
    const settings=h.ctx.extensionSettings.blackboard;
    const before={fidelity:settings.simulationFidelity,custom:settings.customPrompt};
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    assert.equal(settings.gameSystem,'universal');
    assert.match(h.prompts.get('blackboard_system_prompt'),/GAME SYSTEM PROFILE — UNIVERSAL/);
    assert.doesNotMatch(h.tools.get('UpdateBlackboard').parameters.properties.content.description,/base_xp/);
    assert.equal(settings.simulationFidelity,before.fidelity);assert.equal(settings.customPrompt,before.custom);
    assert.equal(h.api.getBlackboard(),original);
    assert.doesNotMatch(h.ui('#blackboard_custom_prompt').val(),/5e-2014/);
    h.ui('#blackboard_game_system').val('dnd5e').trigger('change');
    assert.match(h.prompts.get('blackboard_system_prompt'),/5e-2014/);
    assert.match(h.tools.get('UpdateBlackboard').parameters.properties.content.description,/base_xp/);
    assert.equal(h.api.getBlackboard(),original);
});

test('universal progression survives the complete registered private runner and commit', async () => {
    const h=await host({gameSystem:'universal'});
    h.api.setBlackboard(privateBoard+'\n[MISC #character_progression]\nApprentice.');
    await user(h,'Complete training.');let step=0;
    const result=await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],invoke:async()=>{},request:async messages=>{
        const p=privatePayload(messages);
        if(p.phase==='review')return pass(p);
        if(!step++)return {calls:[{name:'UpdateBlackboard',arguments:{base_revision:0,block_id:'MISC #character_progression',content:'Training completed; learned repair.'}}]};
        return {text:'Training is complete.'};
    }});
    result.commit();assert.match(h.api.getBlackboard(),/learned repair/);
    assert.equal(h.getReport().gameSystem,'universal');result.release();
});
const progression = (awards = []) => ({ version: 1, character_id: 'hero', ruleset: '5e-2014', mode: 'xp', base_xp: 900, baseline_reason: 'Existing level 3', level: 3, classes: [{ name: 'Monk', level: 3 }], awards, pending_choices: [] });
const ledger = p => `[MISC #character_progression]\n${JSON.stringify(p)}`;
const board = () => sheet + '\n' + ledger(progression()) + '\n[SCENE #study]\nClosed box.';
async function update(h, content) { return JSON.parse(await h.tools.get('UpdateBlackboard').action({ action: 'upsert', content })); }
async function user(h, mes = 'act') { h.ctx.chat.push({ is_user: true, mes }); await h.emit('MESSAGE_SENT', h.ctx.chat.length - 1); }
async function toolMessage(h) {
    const m = { is_system: true, extra: { tool_invocations: [{ name: 'UpdateBlackboard', parameters: 'SECRET', result: 'success' }] } };
    h.ctx.chat.push(m); await h.emit('TOOL_CALLS_PERFORMED'); return m;
}

test('entry point defaults to the separated v6 Ultra and tools', async () => {
    const h = await host();
    assert.match(h.prompts.get('blackboard_system_prompt'), /### 21\. CHARACTER PROGRESSION/);
    assert.match(h.prompts.get('blackboard_system_prompt'), /COLD START:/);
    assert.ok(h.tools.has('UpdateBlackboard'));
    assert.ok(h.tools.has('SetSceneBackground'));
    assert.doesNotMatch(h.tools.get('UpdateBlackboard').parameters.properties.action.enum.join(','), /clear/);
    assert.equal(h.api.PROMPT_ULTRA, await readFile(new URL('../prompts/systems/compact-base.md', import.meta.url), 'utf8'));
    assert.equal(h.ui('#blackboard_custom_prompt').val(),h.api.PROMPT_ULTRA);
    assert.doesNotMatch(h.api.PROMPT_ULTRA,/D&D|VERSION PACKET|SetSceneBackground/);
});

test('selecting Ultra or resetting a saved v6 override gives the same v6 base and game profile',async()=>{
    const bundles=JSON.parse((await readFile(new URL('../prompts/system-bundles.js',import.meta.url),'utf8')).split('export const SYSTEM_BUNDLES = ')[1].trim().replace(/;$/,''));
    const h=await host({customPrompt:bundles.compact.legacy});
    const before=h.prompts.get('blackboard_system_prompt');
    h.ui('#blackboard_reset_prompt').trigger('click');
    assert.equal(h.ctx.extensionSettings.blackboard.customPrompt,'');
    assert.equal(h.prompts.get('blackboard_system_prompt'),before);
    h.ui('#blackboard_fidelity_select').val('low').trigger('change');
    h.ui('#blackboard_fidelity_select').val('ultra').trigger('change');
    assert.equal(h.prompts.get('blackboard_system_prompt'),before);
    assert.equal(h.ui('#blackboard_game_profile_preview').val(),gameProfileText({gameSystem:'dnd5e'},'compact'));
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    assert.equal(h.ui('#blackboard_custom_prompt').val(),h.api.PROMPT_ULTRA);
    assert.equal(h.ui('#blackboard_game_profile_preview').val(),gameProfileText({gameSystem:'universal'},'compact'));
});
test('short populated board is expansion, never another cold start', async () => {
    const h = await host(); h.api.setBlackboard('[SCENE #room]\nSmall.');
    const monitor = h.api.getBlackboardMonitorStatus();
    assert.match(monitor, /UNDER-BUDGET/);
    assert.doesNotMatch(monitor, /COLD START:/);
});
test('monitor uses the custom user corridor', async () => {
    const h = await host(); Object.assign(h.ctx.extensionSettings.blackboard, { simulationFidelity: 'custom', targetMinTokens: 4200, targetMaxTokens: 9000 });
    assert.match(h.api.getBlackboardMonitorStatus(), /4200–9000/);
});
test('registered tool atomically rejects an invalid XP batch and does not touch old state', async () => {
    const h = await host(); await update(h, board());
    const before = h.api.getBlackboard();
    const p = progression([{ id: 'dupe', delta: 100, reason: 'goal', at: 'Day 1' }, { id: 'dupe', delta: 100, reason: 'goal', at: 'Day 1' }]);
    const result = await update(h, '[SCENE #study]\nStolen box.\n' + ledger(p));
    assert.equal(result.status, 'error');
    assert.equal(result.state_changed, false);
    assert.equal(h.api.getBlackboard(), before);
});
test('pre-action user snapshot is not overwritten by later tool saves', async () => {
    const h = await host(); h.api.setBlackboard(board()); await user(h);
    const before = h.ctx.chat[0].extra.blackboard_snapshot;
    const p = progression([{ id: 'goal', delta: 100, reason: 'goal', at: 'Day 1' }]);
    await update(h, ledger(p)); await toolMessage(h);
    assert.equal(state.readProgression(h.ctx.chat[0].extra.blackboard_snapshot).xp, 900);
    assert.equal(h.ctx.chat[0].extra.blackboard_snapshot, before);
    assert.equal(state.readProgression(h.ctx.chat[1].extra.blackboard_snapshot).xp, 1000);
    assert.doesNotMatch(h.ctx.chat[1].mes, /SECRET/);
});
test('deleting a complete response with its tools restores world, XP and ages together', async () => {
    const h = await host(); h.api.setBlackboard(board()); await user(h);
    await update(h, ledger(progression([{ id: 'goal', delta: 100, reason: 'goal', at: 'Day 1' }])));
    await toolMessage(h);
    h.ctx.chat.push({ is_user: false, mes: 'done' }); await h.emit('MESSAGE_RECEIVED', 2);
    h.ctx.chat.splice(1); await h.emit('MESSAGE_DELETED');
    assert.equal(state.readProgression(h.api.getBlackboard()).xp, 900);
    assert.equal(h.ctx.chatMetadata.blackboard_engine.ages['misc #character_progression'].changedAt, 0);
});
test('regenerating only final prose retains surviving tool results; dry runs change nothing', async () => {
    const h = await host(); h.api.setBlackboard(board()); await user(h);
    await update(h, ledger(progression([{ id: 'goal', delta: 100, reason: 'goal', at: 'Day 1' }]))); await toolMessage(h);
    h.ctx.chat.push({ is_user: false, mes: 'done' }); await h.emit('MESSAGE_RECEIVED', 2);
    await h.emit('GENERATION_STARTED', 'regenerate', {}, true);
    assert.equal(state.readProgression(h.api.getBlackboard()).xp, 1000);
    await h.emit('GENERATION_STARTED', 'regenerate', {}, false);
    assert.equal(state.readProgression(h.api.getBlackboard()).xp, 1000);
    const repeat = await update(h, ledger(progression([{ id: 'goal', delta: 100, reason: 'goal', at: 'Day 1' }])));
    assert.equal(repeat.progression.xp, 1000);
});
test('STALE advances with user turns, unchanged upsert cannot clear it', async () => {
    const h = await host(); h.api.setBlackboard('[SCENE #wall]\nStone.');
    for (let i = 0; i < 3; i++) { await user(h); await update(h, '[SCENE #wall]\nStone.'); }
    assert.match(h.api.getBlackboardMonitorStatus(), /STALE: \[SCENE #wall\] — 3 user turns/);
    await update(h, '[SCENE #wall]\nCracked.');
    assert.doesNotMatch(h.api.getBlackboardMonitorStatus(), /STALE: \[SCENE #wall\]/);
});
test('chat switching never uses another chat engine or XP ledger', async () => {
    const h = await host(); h.api.setBlackboard(board()); await user(h);
    h.ctx.chatMetadata = { variables: { world_blackboard: '[SCENE #other]\nOther campaign.' } };
    h.ctx.chat = [{ is_user: false, mes: 'other opening' }];
    await h.emit('CHAT_CHANGED');
    assert.match(h.api.getBlackboard(), /Other campaign/);
    assert.equal(state.readProgression(h.api.getBlackboard()), null);
    assert.equal(h.ctx.chatMetadata.blackboard_engine, undefined);
    assert.equal(h.ctx.chat[0].extra, undefined);
    const before = { ...h.saves };
    h.api.getBlackboardMonitorStatus();
    assert.equal(h.ctx.chatMetadata.blackboard_engine, undefined);
    assert.deepEqual(h.saves, before);
    await user(h);
    assert.equal(h.ctx.chatMetadata.blackboard_engine.turn, 1);
});

test('opening an active historical branch restores its board in memory without writing the chat', async () => {
    const historical = '[SCENE #branch]\nThe door is closed.';
    const future = '[SCENE #branch]\nThe door is open.';
    const h = await host({ autoSceneBackground: false });
    const message = { is_user: false, mes: 'Historical reply.' };
    state.writeSnapshot(message, historical, { version: 1, turn: 0, baseline: historical, ages: {} });
    const before = structuredClone(message);
    h.ctx.chat = [message];
    h.ctx.chatMetadata = { variables: { world_blackboard: future } };
    await h.emit('CHAT_CHANGED');
    assert.equal(h.api.getBlackboard(), historical);
    assert.deepEqual(h.ctx.chat, [before]);
    assert.deepEqual(h.saves, { chat: 0, metadata: 0 });
    await user(h);
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_snapshot, historical);
});
test('equal board text restores different age metadata when switching swipes', async () => {
    const h = await host(); h.api.setBlackboard('[SCENE #wall]\nStone.');
    for (let i = 0; i < 4; i++) await user(h);
    const text = h.api.getBlackboard();
    const m = { is_user: false, swipe_id: 0, swipes: ['A', 'B'], swipe_info: [{}, {}] };
    const age = changedAt => ({ version: 1, turn: 4, baseline: '', ages: { 'scene #wall': { content: 'Stone.', changedAt } } });
    state.writeSnapshot(m, text, age(1)); m.swipe_id = 1; state.writeSnapshot(m, text, age(4));
    h.ctx.chat.push(m); m.swipe_id = 0; await h.emit('MESSAGE_SWIPED', 4);
    assert.match(h.api.getBlackboardMonitorStatus(), /STALE: \[SCENE #wall\] — 3/);
    m.swipe_id = 1; await h.emit('MESSAGE_SWIPED', 4);
    assert.doesNotMatch(h.api.getBlackboardMonitorStatus(), /STALE: \[SCENE #wall\]/);
});

const privateBoard = '[MISC #world_clock]\n- Time: Day 1, 02:15:00\n[MISC #simulation_processes]\n' + JSON.stringify({version:1,through:'Day 1, 02:15:00',processes:[]}) + '\n[ENTITIES #hero]\nHP 20/20; owns note.';
const privatePayload = messages => JSON.parse(messages.at(-1).content.split('\n').slice(1).join('\n'));

for (const tier of ['low','mid','high','ultra','custom']) {
    test(`private checkbox alone controls generation at ${tier} fidelity`, async()=>{
        const h=await host({simulationFidelity:tier,privateReview:true,executionModeVersion:1});
        h.api.setBlackboard(privateBoard);await user(h);
        let reviews=0;
        const result=await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],invoke:async()=>{},request:async messages=>{
            const p=privatePayload(messages);
            if(p.phase==='review'){reviews++;return pass(p);}
            return {text:'The room is unchanged.'};
        }});
        assert.equal(reviews,4);result.release();
        const settings=h.ctx.extensionSettings.blackboard;
        const quality=h.ui('#blackboard_custom_prompt').val();
        const snapshot=h.api.getBlackboard();
        h.ui('#blackboard_private_review').prop('checked',false).trigger('change');
        assert.equal(settings.privateReview,false);
        assert.equal(h.ui('#blackboard_private_format').prop('disabled'),true);
        assert.equal(h.ui('#blackboard_custom_prompt').val(),quality);
        assert.equal(h.api.getBlackboard(),snapshot);
        assert.match(h.prompts.get('blackboard_system_prompt'),/EXECUTION MODE — STANDARD/);
        assert.doesNotMatch(h.prompts.get('blackboard_system_prompt'),/EXECUTION MODE — PRIVATE TURNS/);
        assert.equal(await h.runPrivate({type:'normal',api:'kobold',canTools:false,request:()=>assert.fail('No private requests when disabled')}),null);
        h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
        assert.equal(settings.privateReview,true);
        assert.match(h.prompts.get('blackboard_system_prompt'),/EXECUTION MODE — PRIVATE TURNS/);
        assert.equal(h.ui('#blackboard_private_format').prop('disabled'),false);
    });
}

test('legacy Mid starts in standard mode and changing fidelity does not enable private turns',async()=>{
    const h=await host({simulationFidelity:'mid',privateReview:true});
    assert.equal(h.ctx.extensionSettings.blackboard.privateReview,false);
    h.ui('#blackboard_fidelity_select').val('ultra').trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.privateReview,false);
    assert.match(h.prompts.get('blackboard_system_prompt'),/EXECUTION MODE — STANDARD/);
});

test('Ultra corridor is 6000–21000 in preset, UI and monitor, including old saved token values',async()=>{
    const h=await host({targetMinTokens:3500,targetMaxTokens:21000});
    for (const [id, preset] of Object.entries(h.api.FIDELITY_PRESETS)) {
        assert.equal(h.ui(`#blackboard_fidelity_select option[value="${id}"]`).text(), id === 'custom'
            ? preset.name : `${preset.name} — ${preset.minTokens.toLocaleString()}–${preset.maxTokens.toLocaleString()} tokens`);
    }
    assert.equal(h.api.FIDELITY_PRESETS.ultra.minTokens,6000);
    assert.equal(h.api.FIDELITY_PRESETS.ultra.maxTokens,21000);
    assert.equal(h.ui('#blackboard_min_tokens').val(),6000);
    assert.equal(h.ui('#blackboard_max_tokens').val(),21000);
    assert.match(h.api.getBlackboardMonitorStatus(),/Required Corridor: 6000–21000/);
    assert.match(h.prompts.get('blackboard_system_prompt'),/Maintain 6,000–21,000 tokens/);
    const header='[SCENE #hall]\n';
    for(const [tokens,expected] of [[5999,'UNDER-BUDGET'],[6000,'WITHIN SIZE CORRIDOR'],[21000,'WITHIN SIZE CORRIDOR'],[21001,'ABOVE CEILING']]) {
        // Fixed-length synthetic state tests boundary arithmetic, not semantic fullness.
        h.api.setBlackboard(header+'x'.repeat(tokens*4-header.length));
        assert.ok(h.api.getBlackboardMonitorStatus().includes(expected));
    }
    assert.deepEqual(['low','mid','high'].map(t=>[h.api.FIDELITY_PRESETS[t].minTokens,h.api.FIDELITY_PRESETS[t].maxTokens]),
        [[1000,2000],[2000,4000],[4000,8000]]);
});

for (const [tier, min, max] of [['low',1000,2000],['mid',2000,4000],['high',4000,8000]]) {
    test(`${tier}: updated source and corridor reach initialization, selector, reset and monitor`, async()=>{
        const h=await host({simulationFidelity:tier,targetMinTokens:300,targetMaxTokens:600});
        const source=await readFile(new URL(`../prompts/systems/${tier}-base.md`,import.meta.url),'utf8');
        const assertPreset=()=>{
            assert.equal(h.ui('#blackboard_custom_prompt').val(),source);
            const monitoredSource=source.trim().replace('{{getvar::world_blackboard}}','{{getvar::world_blackboard}}'+h.api.getBlackboardMonitorStatus());
            assert.ok(h.prompts.get('blackboard_system_prompt').startsWith(monitoredSource));
            assert.equal(h.ui('#blackboard_min_tokens').val(),min);
            assert.equal(h.ui('#blackboard_max_tokens').val(),max);
            assert.ok(h.api.getBlackboardMonitorStatus().includes(`Required Corridor: ${min}–${max}`));
        };
        assertPreset();
        h.ui('#blackboard_fidelity_select').val('ultra').trigger('change');
        h.ui('#blackboard_fidelity_select').val(tier).trigger('change');
        assertPreset();
        h.ui('#blackboard_custom_prompt').val('My override');
        h.ui('#blackboard_save_prompt').trigger('click');
        assert.equal(h.ctx.extensionSettings.blackboard.customPrompt,'My override');
        h.ui('#blackboard_reset_prompt').trigger('click');
        assert.equal(h.ctx.extensionSettings.blackboard.customPrompt,'');
        assertPreset();
        const header='[SCENE #hall]\n';
        for(const [tokens,expected] of [[min-1,'UNDER-BUDGET'],[min,'WITHIN SIZE CORRIDOR'],[max,'WITHIN SIZE CORRIDOR'],[max+1,'ABOVE CEILING']]) {
            h.api.setBlackboard(header+'x'.repeat(tokens*4-header.length));
            assert.ok(h.api.getBlackboardMonitorStatus().includes(expected));
        }
    });
}

test('downgrading a populated Ultra campaign preserves canon, processes, XP, snapshots and independent options', async()=>{
    const h=await host({privateReview:true,executionModeVersion:1,autoSceneBackground:false});
    const processes={version:1,through:'Day 1, 02:15:00',processes:[{id:'watch_route',owner:'ENTITIES #watch',status:'active',accounted_through:'Day 1, 02:15:00',next_at:'Day 1, 02:20:00',note:'Travelling to the gate.'}]};
    const original=state.validateBoard(board()+'\n[MISC #world_clock]\nTime: Day 1, 02:15:00\n[MISC #simulation_processes]\n'+JSON.stringify(processes)+'\n[ENTITIES #watch]\nTravelling; owns a key.\n[LORE #canon_log]\n'+ 'Established consequences. '.repeat(500)).text;
    h.api.setBlackboard(original);await user(h);
    const saved=JSON.stringify(h.ctx.chat[0].extra);
    const ages=JSON.stringify(h.ctx.chatMetadata.blackboard_engine);
    for(const tier of ['low','mid','high','ultra']) {
        h.ui('#blackboard_fidelity_select').val(tier).trigger('change');
        assert.equal(h.api.getBlackboard(),original);
        assert.equal(JSON.stringify(h.ctx.chat[0].extra),saved);
        assert.equal(JSON.stringify(h.ctx.chatMetadata.blackboard_engine),ages);
        assert.equal(h.ctx.extensionSettings.blackboard.privateReview,true);
        assert.equal(h.ctx.extensionSettings.blackboard.autoSceneBackground,false);
        assert.equal(h.ctx.extensionSettings.blackboard.gameSystem,'dnd5e');
        assert.equal(h.tools.has('SetSceneBackground'),false);
        assert.equal(state.readProgression(h.api.getBlackboard()).xp,900);
    }
});

test('ordinary successful update returns size of the complete resulting board, not only the edited block',async()=>{
    const h=await host({gameSystem:'universal',privateReview:false,executionModeVersion:1});
    h.api.setBlackboard('[SCENE #hall]\nLarge hall.\n[ENTITIES #guard]\nWaiting.');
    const result=await update(h,'[ENTITIES #guard]\nPatrolling the east door.');
    assert.equal(result.status,'success');
    assert.equal(result.board_size.characters,h.api.getBlackboard().length);
    assert.equal(result.board_size.estimated_tokens,Math.ceil(h.api.getBlackboard().length/4));
    assert.equal(result.board_size.estimate_method,'characters/4');
    assert.ok(result.board_size.characters>'[ENTITIES #guard]\nPatrolling the east door.'.length);
});
test('actual private controller leaves chat and canonical state untouched until reviewed commit', async () => {
    const h = await host(); h.api.setBlackboard(privateBoard); await user(h, 'Drop note.');
    const before = JSON.stringify(h.ctx.chat); const canonical = h.api.getBlackboard(); let step = 0;
    const result = await h.runPrivate({ type:'normal', api:'openai', canTools:true, messages:[],
        invoke: () => assert.fail('No native tool expected'),
        request: async messages => {
            const p = privatePayload(messages);
            assert.equal(h.api.getBlackboard(), canonical);
            assert.equal(JSON.stringify(h.ctx.chat), before);
            if (p.phase === 'review') return pass(p);
            if (!step++) return {calls:[{name:'UpdateBlackboard',arguments:JSON.stringify({base_revision:0,content:'[ENTITIES #hero]\nHP 20/20; note dropped.'})}]};
            return {text:'You drop the note.'};
        },
    });
    assert.equal(h.api.getBlackboard(), canonical);
    result.commit(); assert.match(h.api.getBlackboard(), /note dropped/);
    h.ctx.chat.push({is_user:false,mes:'You drop the note.'});
    await h.emit('MESSAGE_RECEIVED', h.ctx.chat.length-1);
    await result.afterSave();
    assert.equal(h.ctx.chat.length, 2);
    assert.equal(h.ctx.chat[1].extra.blackboard_review.reviews, 4);
    assert.equal(h.ctx.chat[1].extra.tool_invocations, undefined);
    assert.equal(h.ctx.chat[1].extra.blackboard_snapshot, h.api.getBlackboard());
    assert.doesNotMatch(h.ctx.chat[1].mes, /PRIVATE|revision|simulation_processes/);
    assert.equal(h.getReport().auditLog.length, 4);
    assert.equal(h.getReport().candidateVersions.length, 1);
    assert.equal(h.getReport().review.stages.length, 4);
    assert.deepEqual(Object.keys(h.getReport().stageFindings), ['time', 'continuity', 'reach', 'narration']);
    assert.equal(h.getReport().invalidationLog.length, 0);
    assert.doesNotMatch(JSON.stringify(h.ctx.chat), /auditLog|candidateVersions|issueLedger|stageFindings|invalidationLog|repair_before|Fixture comparison|"evidence"/);
});

test('issue history is exported privately and never enters published chat metadata',async()=>{
    const h=await host();h.api.setBlackboard(privateBoard);await user(h,'Wait.');let first=true;
    const r=await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],invoke:()=>assert.fail('No tools'),request:async messages=>{
        const p=privatePayload(messages);
        if(p.phase!=='review')return {text:'You wait.'};
        if(first){first=false;return {text:JSON.stringify(report(p,'repair','PRIVATE_FINDING_SENTINEL'))};}
        return pass(p);
    }});
    assert.equal(h.getReport().issueLedger[0].status,'resolved');
    assert.match(JSON.stringify(h.getReport()),/PRIVATE_FINDING_SENTINEL/);
    r.commit();h.ctx.chat.push({is_user:false,mes:'You wait.'});await h.emit('MESSAGE_RECEIVED',h.ctx.chat.length-1);await r.afterSave();
    assert.doesNotMatch(JSON.stringify(h.ctx.chat),/PRIVATE_FINDING_SENTINEL|issueLedger|issue_resolutions/);
    assert.doesNotMatch(JSON.stringify(h.ctx.chatMetadata),/PRIVATE_FINDING_SENTINEL|issueLedger|issue_resolutions/);
});
test('private commit rejects a concurrent inspector edit', async () => {
    const h = await host(); h.api.setBlackboard(privateBoard); await user(h);
    const result = await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],invoke:()=>{},request: async messages => {
        const p=privatePayload(messages);return p.phase==='review'?pass(p):{text:'Nothing changes.'};
    }});
    h.api.setBlackboard(privateBoard.replace('owns note','owns ring'));
    assert.throws(()=>result.commit(), /changed during/);
    result.release();
});
test('disabled review and quiet generations bypass private runner; unsupported backend fails closed', async () => {
    const h = await host();
    assert.equal(await h.runPrivate({type:'quiet'}), null);
    await assert.rejects(h.runPrivate({type:'normal',api:'kobold',canTools:false}), /Chat Completion/);
    h.ctx.extensionSettings.blackboard.privateReview=false;
    assert.equal(await h.runPrivate({type:'normal'}), null);
});

for (const outcome of ['success', 'error', 'notice', 'unknown', 'throw']) {
    test(`visible dice journal and background report: ${outcome}`, async () => {
        const h = await host(); h.api.setBlackboard(privateBoard); await user(h);
        let step = 0, backgroundCalls = 0;
        const r = await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],
            invoke: async name => {
                if (name === 'RollTheDice') return 'Secret NPC rolls a 1d20+5. The result is: 17. Individual rolls: 12';
                backgroundCalls++;
                if (outcome === 'throw') throw new Error('generator failed');
                return outcome === 'unknown' ? 'unrecognized' : JSON.stringify({status:outcome,url:'/user/images/test.png'});
            },
            request: async messages => {
                const p=privatePayload(messages);
                if (p.phase === 'review') return pass(p);
                if (!step++) return {calls:[{name:'RollTheDice',arguments:{formula:'1d20+5',who:'Secret NPC'}},{name:'SetSceneBackground',arguments:{prompt:'Private scene prompt'}}]};
                return {text:'You enter.'};
            },
        });
        assert.equal(backgroundCalls,0);
        assert.equal(h.getReport().background.status,'queued');
        r.commit();
        const m={is_user:false,mes:'You enter.',swipe_id:0,swipes:['You enter.'],swipe_info:[{extra:{}}]};
        h.ctx.chat.push(m);await h.emit('MESSAGE_RECEIVED',1);
        await r.afterSave();await r.afterSave();
        assert.equal(backgroundCalls,1);
        assert.equal(h.getReport().background.status,outcome==='throw'?'error':outcome);
        assert.equal(h.getReport().backgroundRequests.length,1);
        assert.match(m.mes,/RollTheDice: 1d20\+5 — 17; dice: 12/);
        assert.match(m.mes,/SetSceneBackground/);
        assert.doesNotMatch(m.mes,/Secret NPC|Private scene prompt|world_clock/);
        assert.equal(m.extra.tool_invocations,undefined);
        assert.equal(m.swipes[0],m.mes);
        assert.equal(m.swipe_info[0].extra.blackboard_tools.background.status,h.getReport().background.status);
    });
}

test('unsupported browser refuses new opt-in but preserves an existing private setting until explicitly disabled', async () => {
    const env = browserEnvironment({isSecureContext:false,navigator:{},crypto:{}});
    const h = await host({privateReview:false,executionModeVersion:1},env);
    h.api.setBlackboard('[SCENE #room]\nExisting canon.');
    const before = h.api.getBlackboard();
    h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.privateReview,false);
    assert.equal(h.ui('#blackboard_private_review').prop('checked'),false);
    assert.match(h.ui('#blackboard_private_capabilities').text(),/HTTPS/);
    assert.equal(h.api.getBlackboard(),before);
    const enabled = await host({privateReview:true,executionModeVersion:1},env);
    assert.equal(enabled.ctx.extensionSettings.blackboard.privateReview,true);
    assert.equal(enabled.ui('#blackboard_private_review').prop('checked'),true);
    assert.match(enabled.ui('#blackboard_execution_status').text(),/blocked/);
    assert.equal(enabled.ui('#blackboard_private_format').prop('disabled'),true);
    enabled.ui('#blackboard_private_review').prop('checked',false).trigger('change');
    assert.equal(enabled.ctx.extensionSettings.blackboard.privateReview,false);
    assert.match(enabled.ui('#blackboard_execution_status').text(),/Standard/);
});

test('capability failure is shown directly and replaces stale failure diagnostics',async()=>{
    const h=await host();
    h.failPrivate(new Error('Earlier failure'));
    const message='Private Turns unavailable: missing Web Locks. Use HTTPS.';
    h.failPrivate(Object.assign(new Error(message),{code:'BLACKBOARD_PRIVATE_UNAVAILABLE'}));
    assert.equal(h.notices.at(-1),message);
    assert.equal(h.getReport().status,'blocked');
    assert.equal(h.getReport().reason,message);
});

for (const privateReview of [false,true]) test(`master switch disables simulation while backgrounds still execute (${privateReview})`,async()=>{
    const h=await host({privateReview,executionModeVersion:1,autoSceneBackground:true});
    h.api.setBlackboard('[SCENE #room]\nRetained canon.');
    const original=h.api.getBlackboard(), oldUpdate=h.tools.get('UpdateBlackboard').action;
    h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.functionTool,false);
    assert.equal(h.ctx.extensionSettings.blackboard.privateReview,privateReview);
    assert.equal(h.prompts.get('blackboard_system_prompt'),'');
    assert.equal(h.tools.has('UpdateBlackboard'),false);
    assert.equal(h.tools.has('SetSceneBackground'),true);
    assert.match(h.prompts.get('blackboard_bg_prompt'),/BACKGROUND EXECUTION — STANDARD/);
    assert.match(h.prompts.get('blackboard_bg_prompt'),/do not call or wait for UpdateBlackboard/);
    assert.equal(JSON.parse(await oldUpdate({action:'replace_all',content:'erased'})).status,'error');
    assert.equal(h.api.getBlackboard(),original);
    assert.equal(await h.runPrivate({}),null);
    h.imageCommands.imagine={callback:async()=>'/user/images/standalone.png'};
    assert.equal(JSON.parse(await h.tools.get('SetSceneBackground').action({prompt:'A rainy street.'})).status,'success');
    assert.equal(h.ui('#bg1').css('background-image'),'url("/user/images/standalone.png")');
    h.ui('#blackboard_function_tool').prop('checked',true).trigger('change');
    assert.equal(h.tools.has('UpdateBlackboard'),true);
    assert.match(h.prompts.get('blackboard_system_prompt'),/UpdateBlackboard/);
    assert.match(h.prompts.get('blackboard_bg_prompt'),privateReview?/BACKGROUND EXECUTION — PRIVATE/:/BACKGROUND EXECUTION — STANDARD/);
    assert.equal(h.api.getBlackboard(),original);
});

for (const savedMode of [undefined, 'unknown', 'light', 'heavy']) test(`private review mode normalizes existing settings (${savedMode})`, async () => {
    const h = await host({ privateReview:true, executionModeVersion:1, privateReviewMode:savedMode });
    const expected = savedMode === 'light' ? 'light' : 'heavy';
    assert.equal(h.ctx.extensionSettings.blackboard.privateReviewMode, expected);
    assert.equal(h.ui('#blackboard_private_mode').val(), expected);
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'), false);
});

test('review mode selector preserves light preference across standard/master off and regenerates mode instructions', async () => {
    const h = await host({ privateReview:true, executionModeVersion:1 });
    h.api.setBlackboard('[SCENE #room]\nRetained canon.');
    const board = h.api.getBlackboard();
    h.ui('#blackboard_private_mode').val('light').trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.privateReviewMode, 'light');
    assert.match(h.ui('#blackboard_private_mode_desc').text(), /one|single/i);
    assert.match(h.prompts.get('blackboard_system_prompt'), /light|one combined/i);
    h.ui('#blackboard_private_review').prop('checked',false).trigger('change');
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'), true);
    assert.equal(h.ctx.extensionSettings.blackboard.privateReviewMode, 'light');
    assert.match(h.prompts.get('blackboard_system_prompt'), /EXECUTION MODE — STANDARD/);
    h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'), false);
    assert.equal(h.ui('#blackboard_private_mode').val(), 'light');
    h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'), true);
    assert.equal(h.ctx.extensionSettings.blackboard.privateReviewMode, 'light');
    assert.equal(h.api.getBlackboard(), board);
});

test('review mode selector is disabled for unsupported browsers without erasing a saved light preference', async () => {
    const h = await host({ privateReview:true, privateReviewMode:'light', executionModeVersion:1 },
        browserEnvironment({isSecureContext:false,navigator:{},crypto:{}}));
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'), true);
    assert.equal(h.ui('#blackboard_private_mode').val(), 'light');
    assert.equal(h.ctx.extensionSettings.blackboard.privateReviewMode, 'light');
});

test('selected light mode reaches registered runner and commits one final snapshot with its correction report', async () => {
    const h = await host({ privateReview:true, privateReviewMode:'light', executionModeVersion:1, autoSceneBackground:false });
    h.api.setBlackboard(privateBoard); await user(h, 'Wait.');
    const sequence = [];
    const result = await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],
        invoke:()=>assert.fail('No random or external effects in review/correction'),request:async messages=>{
            const p = privatePayload(messages); sequence.push(p.phase);
            if(p.phase==='simulate')return {text:'Original.'};
            if(p.phase==='review'){assert.equal(p.audit.stage,'light');return pass(p);}
            return {text:JSON.stringify({revision:p.head_revision,candidate_id:p.candidate_id,candidate:'You wait.',issue_resolutions:[]})};
        }});
    assert.deepEqual(sequence, ['simulate','review','repair']);
    result.commit(); h.ctx.chat.push({is_user:false,mes:'You wait.'});
    await h.emit('MESSAGE_RECEIVED',h.ctx.chat.length-1); await result.afterSave();
    assert.equal(h.getReport().reviewMode ?? h.getReport().stats?.reviewMode, 'light');
    assert.equal(h.getReport().reviews, 1);
    assert.equal(h.getReport().repairs, 1);
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_snapshot, h.api.getBlackboard());
    assert.ok(!JSON.stringify(h.ctx.chat.at(-1).extra).includes('issue_resolutions'), 'Audit diagnostics remain private');
});

async function completeReportTurn(h, text = 'You wait.', invoke = () => assert.fail('No external tool expected')) {
    h.api.setBlackboard(privateBoard); await user(h, 'Wait.');
    const result = await h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],invoke,request:async messages=>{
        const p = privatePayload(messages);
        if (p.phase === 'review') return pass(p);
        if (p.phase === 'repair') return {text:JSON.stringify({revision:p.head_revision,candidate_id:p.candidate_id,candidate:text,issue_resolutions:[]})};
        return {text};
    }});
    result.commit(); h.ctx.chat.push({is_user:false,mes:text});
    await h.emit('MESSAGE_RECEIVED',h.ctx.chat.length-1); await result.afterSave(); result.release();
}

test('completed Light report survives CHAT_CHANGED clearing memory and exports without entering chat storage', async () => {
    const h = await host({privateReview:true,privateReviewMode:'light',executionModeVersion:1,autoSceneBackground:false});
    await completeReportTurn(h);
    assert.equal(h.getReport().status,'committed');
    await h.emit('CHAT_CHANGED');
    assert.equal(h.getReport(),null,'Chat changes discard only the tab cache, not the persistent archive.');
    await h.exportReport();
    assert.equal(h.exported.length,1);
    const exported = JSON.parse(await h.exported[0].text());
    assert.equal(exported.status,'committed');
    assert.equal(exported.reviewMode,'light');
    assert.equal(exported.reviews,1); assert.equal(exported.repairs,1);
    assert.ok(exported.auditLog.length);
    assert.doesNotMatch(JSON.stringify(h.ctx.chatMetadata),/auditLog|candidateVersions|issueLedger|stageFindings/);
    assert.doesNotMatch(JSON.stringify(h.ctx.chat),/auditLog|candidateVersions|issueLedger|stageFindings/);
});

test('completed report can be exported after a full extension reload using the same browser database', async () => {
    const database = reportDatabase();
    const environment = () => browserEnvironment({indexedDB:database});
    const first = await host({autoSceneBackground:false},environment());
    await completeReportTurn(first,'Reload persistence sentinel.');
    const reloaded = await host({},environment());
    assert.equal(reloaded.getReport(),null);
    await reloaded.exportReport();
    assert.equal(reloaded.exported.length,1);
    assert.equal(JSON.parse(await reloaded.exported[0].text()).candidate,'Reload persistence sentinel.');
});

test('report export is isolated by account, character and chat, including chats with no private history', async () => {
    const h = await host({autoSceneBackground:false});
    await completeReportTurn(h,'Scoped private report sentinel.');
    const original = {chatId:h.ctx.chatId,avatar:h.ctx.characters[0].avatar,account:h.ctx.account,chat:h.ctx.chat,metadata:h.ctx.chatMetadata};
    for (const change of [
        () => { h.ctx.chatId='Unrelated campaign'; },
        () => { h.ctx.characters[0].avatar='different-character.png'; },
        () => { h.ctx.account='other-account'; },
    ]) {
        Object.assign(h.ctx,{chatId:original.chatId,account:original.account});
        h.ctx.characters[0].avatar=original.avatar;
        h.ctx.chat=[];h.ctx.chatMetadata={variables:{}};
        change(); await h.emit('CHAT_CHANGED'); await h.exportReport();
        assert.equal(h.exported.length,0,'A report from another scope must never be downloaded.');
    }
    Object.assign(h.ctx,{chatId:original.chatId,account:original.account,chat:original.chat,chatMetadata:original.metadata});
    h.ctx.characters[0].avatar=original.avatar;
    await h.emit('CHAT_CHANGED'); await h.exportReport();
    assert.equal(h.exported.length,1);
    assert.equal(JSON.parse(await h.exported[0].text()).candidate,'Scoped private report sentinel.');
});

test('a chat with only public summary metadata does not fabricate a lost detailed report', async () => {
    const h = await host();
    h.ctx.chat.push({is_user:false,mes:'Historical answer.',extra:{blackboard_review:{reviewMode:'light',reviews:1,repairs:1}}});
    await h.exportReport();
    assert.equal(h.exported.length,1);
    const summary=JSON.parse(await h.exported[0].text());
    assert.equal(summary.report_kind,'saved_summary'); assert.equal(summary.details_available,false);
    assert.equal(summary.auditLog,undefined); assert.equal(summary.issueLedger,undefined);
    assert.match(h.notices.at(-1),/summary|detail|unavailable|not/i);
});

test('chat switching while loading an archived report cancels download instead of exporting the previous chat',async()=>{
    const database=reportDatabase(),h=await host({autoSceneBackground:false},browserEnvironment({indexedDB:database}));
    await completeReportTurn(h);h.clearReport();
    database.beforeGet=()=>{
        database.beforeGet=null;
        h.ctx.chatId='Chat switched while archive is loading';h.ctx.chat=[];h.ctx.chatMetadata={variables:{}};
    };
    await h.exportReport();
    assert.equal(h.exported.length,0);
    assert.match(h.notices.at(-1),/chat changed|intended chat/i);
});

test('site storage denial before publication retains complete audit in memory and never commits the draft',async()=>{
    const database=reportDatabase(),h=await host({autoSceneBackground:false},browserEnvironment({indexedDB:database}));
    h.api.setBlackboard(privateBoard);await user(h,'Wait.');
    const baseline=h.api.getBlackboard();
    await assert.rejects(h.runPrivate({type:'normal',api:'openai',canTools:true,messages:[],invoke:()=>assert.fail('No tools'),request:async messages=>{
        const p=privatePayload(messages);
        if(p.phase==='review'){
            if(p.audit.stage==='narration')database.error=new Error('Site storage denied during report retention');
            return pass(p);
        }
        return {text:'You wait.'};
    }}),/Site storage denied/);
    assert.equal(h.ctx.chat.length,1);assert.equal(h.api.getBlackboard(),baseline);
    assert.equal(h.getReport().status,'failed');assert.equal(h.getReport().auditLog.length,4);
    assert.equal(h.getReport().candidate,'You wait.');
    await h.exportReport();
    assert.equal(h.exported.length,1,'The surviving in-tab diagnostics remain exportable while browser storage is blocked.');
    assert.equal(JSON.parse(await h.exported[0].text()).auditLog.length,4);
});

test('an unscoped setup failure cannot relabel or overwrite the preceding completed private report',async()=>{
    const h=await host({autoSceneBackground:false});
    await completeReportTurn(h,'Previous committed report.');
    const original=JSON.stringify(h.getReport());
    h.failPrivate(new Error('A new request failed before acquiring a private turn scope'));
    assert.equal(h.getReport().status,'committed');
    assert.equal(JSON.stringify(h.getReport()),original);
    await h.exportReport();
    assert.equal(h.exported.length,1);
    assert.equal(await h.exported[0].text(),JSON.stringify(JSON.parse(original),null,2));
    h.clearReport();await h.exportReport();
    assert.equal(h.exported.length,2);
    assert.equal(await h.exported[1].text(),JSON.stringify(JSON.parse(original),null,2));
});

const campaignState = h => ({chatId:h.ctx.chatId,chat:h.ctx.chat,chatMetadata:h.ctx.chatMetadata});
async function switchCampaign(h, campaign) {
    Object.assign(h.ctx,campaign);
    await h.emit('CHAT_CHANGED');
}
function selectSettingsScope(h, scope) {
    h.ui('#blackboard_settings_scope').val(scope).trigger('change');
}

test('contextual choice opt-in changes live instructions without rewriting quality, profiles, drafts or canon', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:false,
        simulationFidelity:'custom',customPrompt:'CUSTOM QUALITY: preserve player agency and established facts.',
        gameSystem:'universal',simulationFocus:'relationships_social',campaignStyle:'social_intrigue'});
    h.api.setBlackboard('[SCENE #hall]\nContents (COMPLETE): one chair.\n[ENTITIES #broker]\nCautious; remembers the prior refusal.');
    await user(h, 'I offer a modest trial transaction.');
    h.api.syncExtensionPrompt();
    const before = {prompt:h.prompts.get('blackboard_system_prompt'),board:h.api.getBlackboard(),
        snapshot:h.ctx.chat[0].extra.blackboard_snapshot,quality:h.ctx.extensionSettings.blackboard.customPrompt,
        profile:h.ui('#blackboard_game_profile_preview').val(),campaign:h.ui('#blackboard_campaign_layers_preview').val()};
    const qualityDraft = before.quality + '\nUNSAVED QUALITY DRAFT';
    const backgroundDraft = 'UNSAVED BACKGROUND DRAFT';
    h.ui('#blackboard_custom_prompt').val(qualityDraft);
    h.ui('#blackboard_background_custom_prompt').val(backgroundDraft);
    assert.equal(h.ctx.extensionSettings.blackboard.contextualChoices,false);
    const instructions = choiceResolutionInstructions({contextualChoices:true});
    assert.ok(instructions.length > 100);
    assert.equal(h.prompts.get('blackboard_system_prompt').includes(instructions),false);
    h.ui('#blackboard_contextual_choices').prop('checked',true).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.contextualChoices,true);
    assert.equal(h.ui('#blackboard_choice_prompt_preview').val(),instructions);
    assert.ok(h.prompts.get('blackboard_system_prompt').includes(instructions));
    const composed = h.ui('#blackboard_composed_prompt_preview').val();
    assert.ok(composed.indexOf(instructions) > composed.indexOf(before.profile));
    assert.ok(composed.indexOf(instructions) > composed.indexOf(before.campaign));
    assert.ok(composed.indexOf(instructions) < composed.indexOf('EXECUTION MODE — STANDARD'));
    assert.equal(h.ctx.extensionSettings.blackboard.customPrompt,before.quality);
    assert.equal(h.ui('#blackboard_custom_prompt').val(),qualityDraft);
    assert.equal(h.ui('#blackboard_background_custom_prompt').val(),backgroundDraft);
    assert.equal(h.ui('#blackboard_game_profile_preview').val(),before.profile);
    assert.equal(h.ui('#blackboard_campaign_layers_preview').val(),before.campaign);
    assert.equal(h.api.getBlackboard(),before.board);
    assert.equal(h.ctx.chat[0].extra.blackboard_snapshot,before.snapshot);
    h.ui('#blackboard_contextual_choices').prop('checked',false).trigger('change');
    assert.equal(h.prompts.get('blackboard_system_prompt'),before.prompt,'Turning the layer off restores the exact ordinary injection.');
    assert.equal(h.ui('#blackboard_custom_prompt').val(),qualityDraft);
    assert.equal(h.ui('#blackboard_background_custom_prompt').val(),backgroundDraft);
});

test('contextual choice preference follows Global/This chat and survives reload and independent branches', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_contextual_choices').prop('checked',true).trigger('change');
    assert.equal(h.ctx.chatMetadata.blackboard_settings.values.contextualChoices,true);
    assert.equal(h.ctx.extensionSettings.blackboard.contextualChoices,false);
    const saved = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    const reloaded = await host(h.ctx.extensionSettings.blackboard,undefined,saved);
    assert.equal(reloaded.ui('#blackboard_contextual_choices').prop('checked'),true);
    assert.ok(reloaded.prompts.get('blackboard_system_prompt').includes(choiceResolutionInstructions({contextualChoices:true})));
    const original = campaignState(reloaded);
    await switchCampaign(reloaded,{chatId:'Choice branch',chat:[],chatMetadata:structuredClone(saved)});
    reloaded.ui('#blackboard_contextual_choices').prop('checked',false).trigger('change');
    assert.equal(reloaded.ctx.chatMetadata.blackboard_settings.values.contextualChoices,false);
    await switchCampaign(reloaded,original);
    assert.equal(reloaded.ui('#blackboard_contextual_choices').prop('checked'),true);
    selectSettingsScope(reloaded,'global');
    assert.equal(reloaded.ui('#blackboard_contextual_choices').prop('checked'),false);
    assert.equal(reloaded.prompts.get('blackboard_system_prompt').includes(choiceResolutionInstructions({contextualChoices:true})),false);
    selectSettingsScope(reloaded,'chat');
    assert.equal(reloaded.ui('#blackboard_contextual_choices').prop('checked'),true);
});

test('contextual choices stay out of backgrounds-only mode and disabling the layer retains normal dice', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,contextualChoices:true,autoSceneBackground:true});
    const instructions = choiceResolutionInstructions({contextualChoices:true});
    assert.ok(h.prompts.get('blackboard_system_prompt').includes(instructions));
    h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
    const background = h.prompts.get('blackboard_bg_prompt');
    const ordinaryBackgroundOnly = await host({privateReview:false,executionModeVersion:1,
        contextualChoices:false,functionTool:false,autoSceneBackground:true});
    assert.equal(h.ctx.extensionSettings.blackboard.contextualChoices,true);
    assert.equal(h.prompts.get('blackboard_system_prompt'),'');
    assert.equal(background,ordinaryBackgroundOnly.prompts.get('blackboard_bg_prompt'));
    assert.equal(background.includes(instructions),false);
    assert.equal(h.tools.has('SetSceneBackground'),true);
    assert.match(h.ui('#blackboard_choice_status').text(),/Inactive/);
    h.ui('#blackboard_function_tool').prop('checked',true).trigger('change');
    h.ui('#blackboard_contextual_choices').prop('checked',false).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.contextualChoices,false);
    const receipt = JSON.parse(await h.tools.get('RollBlackboardDice').action({formula:'1d1+4'}));
    assert.equal(receipt.status,'success');
    assert.equal(receipt.total,5);
    assert.equal(receipt.source,'simulation-blackboard');
    assert.equal(h.prompts.get('blackboard_system_prompt').includes(instructions),false);
});

test('contextual choice receipts and exact policy survive the private pipeline without audit or repair rerolls', async () => {
    // Synthetic provider choices test transport/state ownership, not an LLM's probability judgement.
    const h = await host({privateReview:true,privateReviewMode:'light',executionModeVersion:1,
        contextualChoices:true,autoSceneBackground:false});
    h.api.setBlackboard(privateBoard + '\n[ENTITIES #broker]\nCautious; deciding whether to offer a limited trial.');
    await user(h, 'I offer a limited trial transaction.');
    const originalBoard = h.api.getBlackboard();
    const frozen = freezeChoiceResolution({contextualChoices:true});
    const faces = ['Offer a limited trial','Decline for now','Decline for now'];
    const phases = [], requests = [], received = [];
    let simulationStep = 0, chosen, candidate;
    const result = await h.runPrivate({type:'normal',api:'openai',canTools:true,
        messages:[{role:'system',content:h.prompts.get('blackboard_system_prompt')},
            {role:'user',content:'I offer a limited trial transaction.'}],
        invoke:async (name,args) => {
            assert.equal(name,'RollBlackboardDice');
            assert.equal(received.length,0,'The same choice must be drawn only once.');
            const raw = await h.tools.get(name).action(args);
            const receipt = JSON.parse(raw); received.push(receipt);
            assert.equal(receipt.source,'simulation-blackboard');
            assert.equal(receipt.total,null);
            chosen = receipt.face_values[0];
            assert.ok(faces.includes(chosen));
            candidate = 'The broker decides: ' + chosen + '.';
            return raw;
        },
        request:async (messages,allowed) => {
            const p = privatePayload(messages); phases.push(p.phase);
            requests.push({phase:p.phase,allowed:[...allowed]});
            assert.equal(h.api.getBlackboard(),originalBoard,'Only the private draft changes before commit.');
            if (p.phase === 'simulate') {
                assert.ok(messages.some(m => typeof m.content === 'string' && m.content.includes(frozen.instructions)));
                if (simulationStep++ === 0) return {calls:[{name:'RollBlackboardDice',arguments:{faces,face_type:'symbol',count:1,label:'Broker response'}}]};
                assert.equal(p.rolls.length,1);
                assert.equal(JSON.stringify(JSON.parse(p.rolls[0].result)),JSON.stringify(received[0]));
                if (simulationStep === 2) return {calls:[{name:'UpdateBlackboard',arguments:{base_revision:p.head_revision,
                    content:'[ENTITIES #broker]\nCautious; current decision: ' + chosen + '. Grounds: limited practical risk.'}}]};
                return {text:candidate};
            }
            assert.ok(messages[0].content.includes(frozen.reviewCriteria.combined),'Audits and correction receive the frozen applicable policy.');
            if (p.phase === 'review') {
                assert.deepEqual([...allowed],[]);
                return pass(p);
            }
            assert.deepEqual([...allowed],['UpdateBlackboard']);
            return {text:JSON.stringify({revision:p.head_revision,candidate_id:p.candidate_id,candidate,issue_resolutions:[]})};
        }});
    assert.deepEqual(phases,['simulate','simulate','simulate','review','repair']);
    assert.equal(received.length,1);
    assert.ok(requests.filter(r=>r.phase==='simulate').every(r=>r.allowed.includes('RollBlackboardDice')));
    result.commit(); h.ctx.chat.push({is_user:false,mes:candidate});
    await h.emit('MESSAGE_RECEIVED',h.ctx.chat.length-1); await result.afterSave(); result.release();
    const report = h.getReport();
    assert.equal(JSON.stringify(report.campaignLayers.choiceResolution),JSON.stringify(frozen));
    assert.equal(report.rolls.length,1);
    assert.equal(JSON.stringify(JSON.parse(report.rolls[0].result)),JSON.stringify(received[0]));
    assert.ok(h.api.getBlackboard().includes('current decision: ' + chosen));
    assert.equal(report.candidate,candidate);
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_snapshot,h.api.getBlackboard());
    assert.equal(JSON.stringify(h.ctx.chatMetadata).includes('choiceResolution'),false,'Exact private policy belongs to the report, not board metadata.');
    assert.equal(JSON.stringify(h.ctx.chat).includes(frozen.instructions),false);
});

test('campaign directions update the real composed prompt without changing canon or the saved quality source', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:false});
    const original = h.prompts.get('blackboard_system_prompt');
    h.api.setBlackboard('[SCENE #hall]\nA mundane hall. Contents (COMPLETE): one chair.');
    const board = h.api.getBlackboard();
    const source = h.ui('#blackboard_custom_prompt').val();
    h.ui('#blackboard_custom_prompt').val(source + '\nUnsaved quality draft.');
    const choices = {simulation_focus:'relationships_social',campaign_style:'deductive',campaign_tone:'hopeful',narrative_style:'concise'};
    for (const [name, value] of Object.entries(choices)) h.ui(`#blackboard_${name}`).val(value).trigger('change');
    assert.match(h.prompts.get('blackboard_system_prompt'),/RELATIONSHIPS|Relationships/);
    assert.doesNotMatch(h.prompts.get('blackboard_system_prompt'),/Grimdark describes its atmosphere/);
    assert.equal(h.ctx.extensionSettings.blackboard.customPrompt,'');
    assert.match(h.ui('#blackboard_custom_prompt').val(),/Unsaved quality draft/);
    assert.equal(h.api.getBlackboard(),board);
    assert.ok(h.ui('#blackboard_campaign_layers_preview').val().length > 100);
    h.ui('#blackboard_simulation_focus').val('general').trigger('change');
    for (const name of ['campaign_style','campaign_tone','narrative_style']) h.ui(`#blackboard_${name}`).val('inherit').trigger('change');
    const pristine = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:false,qualitySeparationVersion:1});
    pristine.api.setBlackboard(board);
    assert.equal(h.prompts.get('blackboard_system_prompt'),pristine.prompts.get('blackboard_system_prompt'));
    assert.match(original,/CAMPAIGN TONE — GRIMDARK/, 'The former built-in tone becomes a visible independent selection.');
});

test('campaign layers belong to the selected settings scope and survive serialized reload and independent branches', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_simulation_focus').val('relationships_social').trigger('change');
    h.ui('#blackboard_campaign_style').val('exploration').trigger('change');
    h.ui('#blackboard_campaign_tone').val('balanced').trigger('change');
    h.ui('#blackboard_narrative_style').val('evocative').trigger('change');
    const saved = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    const reloaded = await host({privateReview:false,executionModeVersion:1},undefined,saved);
    assert.equal(reloaded.ui('#blackboard_simulation_focus').val(),'relationships_social');
    assert.equal(reloaded.ui('#blackboard_campaign_style').val(),'exploration');
    assert.equal(reloaded.ui('#blackboard_campaign_tone').val(),'balanced');
    assert.equal(reloaded.ui('#blackboard_narrative_style').val(),'evocative');
    assert.notEqual(reloaded.ctx.extensionSettings.blackboard.simulationFocus,'relationships_social', 'Reading local preferences must not copy them into untouched global settings.');
    const original = campaignState(reloaded);
    await switchCampaign(reloaded,{chatId:'Direction branch',chat:[],chatMetadata:structuredClone(saved)});
    reloaded.ui('#blackboard_campaign_style').val('survival').trigger('change');
    await switchCampaign(reloaded,original);
    assert.equal(reloaded.ui('#blackboard_campaign_style').val(),'exploration');
    selectSettingsScope(reloaded,'global');
    assert.equal(reloaded.ui('#blackboard_simulation_focus').val(),'general');
    assert.equal(reloaded.ui('#blackboard_campaign_style').val(),'inherit');
    selectSettingsScope(reloaded,'chat');
    assert.equal(reloaded.ui('#blackboard_simulation_focus').val(),'relationships_social');
    assert.equal(reloaded.ui('#blackboard_campaign_style').val(),'exploration');
});

test('campaign supplements stay out of backgrounds-only mode and private reports retain their exact instructions', async () => {
    const settings = {privateReview:true,privateReviewMode:'light',executionModeVersion:1,simulationFocus:'relationships_social',campaignStyle:'adventure',campaignTone:'hopeful',narrativeStyle:'concise'};
    const h = await host(settings);
    await completeReportTurn(h,'The reviewed social scene is complete.');
    const report = h.getReport();
    assert.ok(report.campaignLayers.instructions.length > 100);
    assert.equal(report.reviews,1); assert.equal(report.repairs,1);
    assert.equal(report.requests,3);
    assert.equal(JSON.stringify(h.ctx.chatMetadata).includes('reviewCriteria'),false);
    h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
    assert.equal(h.prompts.get('blackboard_system_prompt'),'');
    assert.doesNotMatch(h.prompts.get('blackboard_bg_prompt'),/CAMPAIGN STYLE|RELATIONSHIPS|CAMPAIGN TONE/);
    assert.equal(h.tools.has('SetSceneBackground'),true);
    assert.equal(h.tools.has('UpdateBlackboard'),false);
});

test('campaign opt-in copies preferences while leaving global settings, canon and rollback snapshots intact', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    h.api.setBlackboard('[SCENE #room]\nExisting immutable canon.');
    await user(h,'Look.');
    const originalBoard = h.api.getBlackboard();
    const originalSnapshot = h.ctx.chat[0].extra.blackboard_snapshot;
    const globals = JSON.stringify(h.ctx.extensionSettings.blackboard);
    assert.equal(h.ctx.chatMetadata.blackboard_settings,undefined,'Reading defaults must not opt the chat into a local configuration.');
    selectSettingsScope(h,'chat');
    const record = h.ctx.chatMetadata.blackboard_settings;
    assert.equal(record.version,1); assert.equal(record.enabled,true);
    assert.notEqual(record.values,h.ctx.extensionSettings.blackboard);
    h.ui('#blackboard_fidelity_select').val('low').trigger('change');
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    h.ui('#blackboard_private_mode').val('light').trigger('change');
    h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
    assert.equal(record.values.simulationFidelity,'low');
    assert.equal(record.values.gameSystem,'universal');
    assert.equal(record.values.privateReviewMode,'light');
    assert.equal(record.values.autoSceneBackground,false);
    assert.equal(JSON.stringify(h.ctx.extensionSettings.blackboard),globals);
    assert.equal(h.api.getBlackboard(),originalBoard);
    assert.equal(h.ctx.chat[0].extra.blackboard_snapshot,originalSnapshot);
    assert.match(h.prompts.get('blackboard_system_prompt'),/GAME SYSTEM PROFILE — UNIVERSAL/);
    assert.doesNotMatch(h.tools.get('UpdateBlackboard').parameters.properties.content.description,/base_xp/);
    assert.equal(h.tools.has('SetSceneBackground'),false);
});

test('campaign switching refreshes native controls, schemas and prompts without carrying local settings into global defaults', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:true});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_fidelity_select').val('low').trigger('change');
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
    const a = campaignState(h);
    const b = {chatId:'Campaign B',chat:[],chatMetadata:{variables:{}}};
    await switchCampaign(h,b);
    assert.equal(h.ui('#blackboard_settings_scope').val(),'global');
    assert.equal(h.ui('#blackboard_fidelity_select').val(),'ultra');
    assert.equal(h.ui('#blackboard_game_system').val(),'dnd5e');
    assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'),true);
    assert.match(h.prompts.get('blackboard_system_prompt'),/5e-2014/);
    assert.match(h.tools.get('UpdateBlackboard').parameters.properties.content.description,/base_xp/);
    assert.equal(h.tools.has('SetSceneBackground'),true);
    h.ui('#blackboard_fidelity_select').val('high').trigger('change');
    h.ui('#blackboard_private_mode').val('light').trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.simulationFidelity,'high');
    assert.equal(a.chatMetadata.blackboard_settings.values.simulationFidelity,'low');
    await switchCampaign(h,a);
    assert.equal(h.ui('#blackboard_settings_scope').val(),'chat');
    assert.equal(h.ui('#blackboard_fidelity_select').val(),'low');
    assert.equal(h.ui('#blackboard_game_system').val(),'universal');
    assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'),false);
    assert.equal(h.ui('#blackboard_private_mode').val(),'heavy','A keeps its copied preference after B changes the global default.');
    assert.match(h.prompts.get('blackboard_system_prompt'),/GAME SYSTEM PROFILE — UNIVERSAL/);
    assert.equal(h.tools.has('SetSceneBackground'),false);
    await switchCampaign(h,b);
    assert.equal(h.ui('#blackboard_fidelity_select').val(),'high');
    assert.equal(h.ui('#blackboard_private_mode').val(),'light');
});

test('two local campaigns isolate every editor action, including custom budgets and prompt Save after a chat switch', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    const globals = JSON.stringify(h.ctx.extensionSettings.blackboard);
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_custom_prompt').val('Campaign A saved quality.');
    h.ui('#blackboard_save_prompt').trigger('click');
    h.ui('#blackboard_background_custom_prompt').val('Campaign A background.');
    h.ui('#blackboard_save_bg_prompt').trigger('click');
    h.ui('#blackboard_history_rollback').prop('checked',false).trigger('change');
    const a = campaignState(h);
    h.ui('#blackboard_custom_prompt').val('Campaign A unsaved quality draft.');
    h.ui('#blackboard_background_custom_prompt').val('Campaign A unsaved background draft.');
    await switchCampaign(h,{chatId:'Independent local B',chat:[],chatMetadata:{variables:{}}});
    selectSettingsScope(h,'chat');
    assert.doesNotMatch(h.ui('#blackboard_custom_prompt').val(),/Campaign A/);
    assert.doesNotMatch(h.ui('#blackboard_background_custom_prompt').val(),/Campaign A/);
    h.ui('#blackboard_fidelity_select').val('custom').trigger('change');
    h.ui('#blackboard_min_tokens').val(1350).trigger('change');
    h.ui('#blackboard_max_tokens').val(4850).trigger('change');
    h.ui('#blackboard_custom_prompt').val('Campaign B saved quality.');
    h.ui('#blackboard_save_prompt').trigger('click');
    h.ui('#blackboard_background_custom_prompt').val('Campaign B background.');
    h.ui('#blackboard_save_bg_prompt').trigger('click');
    h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
    h.ui('#blackboard_private_mode').val('light').trigger('change');
    h.ui('#blackboard_private_format').val('full').trigger('change');
    const b = campaignState(h), localB = b.chatMetadata.blackboard_settings.values;
    assert.equal(localB.targetMinTokens,1350); assert.equal(localB.targetMaxTokens,4850);
    assert.equal(localB.privateReview,true); assert.equal(localB.privateReviewMode,'light');
    assert.equal(localB.privateReviewFormat,'full');
    assert.equal(localB.customPrompt,'Campaign B saved quality.');
    assert.equal(a.chatMetadata.blackboard_settings.values.customPrompt,'Campaign A saved quality.');
    assert.equal(a.chatMetadata.blackboard_settings.values.customBackgroundPrompt,'Campaign A background.');
    await switchCampaign(h,a);
    assert.equal(h.ui('#blackboard_custom_prompt').val(),'Campaign A unsaved quality draft.');
    assert.equal(h.ui('#blackboard_background_custom_prompt').val(),'Campaign A unsaved background draft.');
    assert.equal(a.chatMetadata.blackboard_settings.values.customPrompt,'Campaign A saved quality.','Restoring an editor draft must not save it.');
    assert.equal(a.chatMetadata.blackboard_settings.values.customBackgroundPrompt,'Campaign A background.');
    assert.equal(h.ui('#blackboard_history_rollback').prop('checked'),false);
    assert.equal(h.ui('#blackboard_private_review').prop('checked'),false);
    assert.equal(h.ui('#blackboard_private_format').val(),'diff');
    h.ui('#blackboard_save_prompt').trigger('click');
    h.ui('#blackboard_save_bg_prompt').trigger('click');
    assert.equal(a.chatMetadata.blackboard_settings.values.customPrompt,'Campaign A unsaved quality draft.');
    assert.equal(a.chatMetadata.blackboard_settings.values.customBackgroundPrompt,'Campaign A unsaved background draft.');
    assert.equal(localB.customPrompt,'Campaign B saved quality.','Save must never write through a handler captured for a previous chat.');
    assert.equal(localB.customBackgroundPrompt,'Campaign B background.');
    assert.equal(JSON.stringify(h.ctx.extensionSettings.blackboard),globals);
});

test('returning to global settings retains local preferences, and explicit reset copies the latest defaults only into this chat', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:true});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
    const retained = h.ctx.chatMetadata.blackboard_settings.values;
    selectSettingsScope(h,'global');
    assert.equal(h.ctx.chatMetadata.blackboard_settings.enabled,false);
    assert.equal(retained.gameSystem,'universal');
    assert.equal(h.ui('#blackboard_game_system').val(),'dnd5e');
    h.ui('#blackboard_fidelity_select').val('high').trigger('change');
    const globals = JSON.stringify(h.ctx.extensionSettings.blackboard);
    selectSettingsScope(h,'chat');
    assert.equal(h.ui('#blackboard_game_system').val(),'universal');
    assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'),false);
    h.ui('#blackboard_reset_chat_settings').trigger('click');
    assert.equal(h.ctx.chatMetadata.blackboard_settings.enabled,true);
    assert.equal(h.ui('#blackboard_game_system').val(),'dnd5e');
    assert.equal(h.ui('#blackboard_fidelity_select').val(),'high');
    assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'),true);
    assert.equal(JSON.stringify(h.ctx.extensionSettings.blackboard),globals);
});

test('saved local settings survive extension reload and inherited branches become independent copies', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    h.ui('#blackboard_fidelity_select').val('low').trigger('change');
    h.ui('#blackboard_custom_prompt').val('Persistent local quality instructions.');
    h.ui('#blackboard_save_prompt').trigger('click');
    const saved = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    const reloaded = await host({privateReview:false,executionModeVersion:1},undefined,saved);
    assert.equal(reloaded.ui('#blackboard_settings_scope').val(),'chat');
    assert.equal(reloaded.ui('#blackboard_game_system').val(),'universal');
    assert.equal(reloaded.ui('#blackboard_fidelity_select').val(),'low');
    assert.equal(reloaded.ui('#blackboard_custom_prompt').val(),'Persistent local quality instructions.');
    assert.match(reloaded.prompts.get('blackboard_system_prompt'),/Persistent local quality instructions/);
    const original = campaignState(reloaded);
    const branch = {chatId:'Test campaign - Branch #1',chat:structuredClone(original.chat),chatMetadata:structuredClone(original.chatMetadata)};
    await switchCampaign(reloaded,branch);
    assert.equal(reloaded.ui('#blackboard_game_system').val(),'universal');
    reloaded.ui('#blackboard_game_system').val('dnd5e').trigger('change');
    reloaded.ui('#blackboard_custom_prompt').val('Branch-specific quality instructions.');
    reloaded.ui('#blackboard_save_prompt').trigger('click');
    await switchCampaign(reloaded,original);
    assert.equal(reloaded.ui('#blackboard_game_system').val(),'universal');
    assert.equal(reloaded.ui('#blackboard_custom_prompt').val(),'Persistent local quality instructions.');
    assert.equal(branch.chatMetadata.blackboard_settings.values.customPrompt,'Branch-specific quality instructions.');
});

test('campaign master switch and backgrounds remain independent across chat changes', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:false});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
    h.ui('#blackboard_auto_scene_background').prop('checked',true).trigger('change');
    const a = campaignState(h);
    assert.equal(h.tools.has('UpdateBlackboard'),false);
    assert.equal(h.tools.has('SetSceneBackground'),true);
    assert.equal(h.prompts.get('blackboard_system_prompt'),'');
    assert.match(h.prompts.get('blackboard_bg_prompt'),/BACKGROUND EXECUTION — STANDARD/);
    assert.equal(await h.runPrivate({type:'normal'}),null);
    await switchCampaign(h,{chatId:'Global simulation campaign',chat:[],chatMetadata:{variables:{}}});
    assert.equal(h.tools.has('UpdateBlackboard'),true);
    assert.equal(h.tools.has('SetSceneBackground'),false);
    assert.match(h.prompts.get('blackboard_system_prompt'),/UpdateBlackboard/);
    assert.equal(h.prompts.get('blackboard_bg_prompt'),'');
    await switchCampaign(h,a);
    assert.equal(h.ui('#blackboard_function_tool').prop('checked'),false);
    assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'),true);
    assert.equal(h.tools.has('UpdateBlackboard'),false);
    assert.equal(h.tools.has('SetSceneBackground'),true);
    assert.equal(h.ctx.extensionSettings.blackboard.functionTool,true);
    assert.equal(h.ctx.extensionSettings.blackboard.autoSceneBackground,false);
});

test('local light review and universal profile reach the registered private runner without changing global execution defaults', async () => {
    const h = await host({privateReview:false,executionModeVersion:1,autoSceneBackground:false});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_game_system').val('universal').trigger('change');
    h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
    h.ui('#blackboard_private_mode').val('light').trigger('change');
    const globals = JSON.stringify(h.ctx.extensionSettings.blackboard);
    await completeReportTurn(h,'The locally configured turn is complete.');
    assert.equal(h.getReport().reviewMode,'light');
    assert.equal(h.getReport().gameSystem,'universal');
    assert.equal(h.getReport().reviews,1); assert.equal(h.getReport().repairs,1);
    assert.equal(JSON.stringify(h.ctx.extensionSettings.blackboard),globals);
    assert.equal(h.ctx.chatMetadata.blackboard_settings.values.privateReview,true);
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_snapshot,h.api.getBlackboard());
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_settings,undefined,'Only the final board is an answer snapshot; campaign preferences stay in chat metadata.');
});

test('settings writes are rejected during a chat-load gap and resume only after CHAT_CHANGED refreshes the displayed configuration', async () => {
    for(const initialScope of ['global','chat']){
        const h=await host({privateReview:false,executionModeVersion:1,autoSceneBackground:true});
        if(initialScope==='chat'){
            selectSettingsScope(h,'chat');
            h.ui('#blackboard_game_system').val('universal').trigger('change');
            h.ui('#blackboard_custom_prompt').val('Campaign A saved instructions.');
            h.ui('#blackboard_save_prompt').trigger('click');
        }
        const globals=h.ctx.extensionSettings.blackboard;
        const oldPreferences=initialScope==='chat'?h.ctx.chatMetadata.blackboard_settings.values:globals;
        const globalBefore=JSON.stringify(globals),oldBefore=JSON.stringify(oldPreferences);
        const newPreferences={...structuredClone(globals),customPrompt:'Campaign B saved instructions.',gameSystem:'dnd5e',privateReview:false};
        h.ctx.chatId='Campaign loading before its event';
        h.ctx.chat=[];
        h.ctx.chatMetadata={variables:{},blackboard_settings:{version:1,enabled:true,values:newPreferences}};
        const newBefore=JSON.stringify(newPreferences);
        // Stock SillyTavern replaces its context before emitting CHAT_CHANGED.
        // The still-visible settings panel must not write into either campaign.
        h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
        h.ui('#blackboard_auto_scene_background').prop('checked',false).trigger('change');
        selectSettingsScope(h,'global');
        h.ui('#blackboard_custom_prompt').val('Rejected stale quality Save.');
        h.ui('#blackboard_save_prompt').trigger('click');
        h.ui('#blackboard_background_custom_prompt').val('Rejected stale background Save.');
        h.ui('#blackboard_save_bg_prompt').trigger('click');
        assert.equal(JSON.stringify(globals),globalBefore,`${initialScope}: stale controls cannot change global defaults.`);
        assert.equal(JSON.stringify(oldPreferences),oldBefore,`${initialScope}: stale controls cannot change the departed chat.`);
        assert.equal(JSON.stringify(newPreferences),newBefore,`${initialScope}: a loading chat cannot receive writes from the previous view.`);
        assert.equal(h.ctx.chatMetadata.blackboard_settings.enabled,true,'The rejected scope selector must not disable the incoming override.');
        assert.match(h.notices.at(-1),/chat is changing|finish loading/i);
        await h.emit('CHAT_CHANGED');
        assert.equal(h.ui('#blackboard_settings_scope').val(),'chat');
        assert.equal(h.ui('#blackboard_custom_prompt').val(),'Campaign B saved instructions.');
        assert.equal(h.ui('#blackboard_function_tool').prop('checked'),true);
        assert.equal(h.ui('#blackboard_auto_scene_background').prop('checked'),true);
        h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
        h.ui('#blackboard_custom_prompt').val('Campaign B intentionally edited after loading.');
        h.ui('#blackboard_save_prompt').trigger('click');
        assert.equal(newPreferences.functionTool,false);
        assert.equal(newPreferences.customPrompt,'Campaign B intentionally edited after loading.');
        assert.equal(JSON.stringify(globals),globalBefore);
        assert.equal(JSON.stringify(oldPreferences),oldBefore);
    }
});

test('separate narration is explicit opt-in and independent of Private Turn audits', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    const originalPrompt = h.prompts.get('blackboard_system_prompt');
    assert.equal(h.ctx.extensionSettings.blackboard.separateNarration,false);
    assert.equal(h.ui('#blackboard_separate_narration').prop('checked'),false);
    h.ui('#blackboard_separate_narration').prop('checked',true).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.separateNarration,true);
    assert.equal(h.ctx.extensionSettings.blackboard.privateReview,false);
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'),true,'Audit choices stay inactive without audits.');
    assert.equal(h.ui('#blackboard_private_format').prop('disabled'),false,'Working history also applies to separated preparation.');
    assert.match(h.ui('#blackboard_execution_status').text(),/Separate narration/);
    h.ui('#blackboard_private_review').prop('checked',true).trigger('change');
    assert.equal(h.ui('#blackboard_private_mode').prop('disabled'),false);
    assert.equal(h.ctx.extensionSettings.blackboard.separateNarration,true);
    h.ui('#blackboard_function_tool').prop('checked',false).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.separateNarration,true,'Disabling the extension retains the opt-in preference.');
    assert.equal(h.prompts.get('blackboard_system_prompt'),'');
    assert.equal(h.ui('#blackboard_private_format').prop('disabled'),true);
    assert.equal(h.tools.has('SetSceneBackground'),true,'Backgrounds retain their independent switch.');
    h.ui('#blackboard_function_tool').prop('checked',true).trigger('change');
    h.ui('#blackboard_separate_narration').prop('checked',false).trigger('change');
    h.ui('#blackboard_private_review').prop('checked',false).trigger('change');
    assert.equal(h.prompts.get('blackboard_system_prompt'),originalPrompt,'Turning compatibility off restores the original injected instructions.');
});

test('separate narration preference belongs to its settings scope and survives reload and branching', async () => {
    const h = await host({privateReview:false,executionModeVersion:1});
    selectSettingsScope(h,'chat');
    h.ui('#blackboard_separate_narration').prop('checked',true).trigger('change');
    const local = h.ctx.chatMetadata.blackboard_settings.values;
    assert.equal(local.separateNarration,true);
    assert.equal(h.ctx.extensionSettings.blackboard.separateNarration,false);
    const saved = structuredClone(h.ctx.chatMetadata);
    selectSettingsScope(h,'global');
    assert.equal(h.ui('#blackboard_separate_narration').prop('checked'),false);
    selectSettingsScope(h,'chat');
    assert.equal(h.ui('#blackboard_separate_narration').prop('checked'),true);
    const reloaded = await host(h.ctx.extensionSettings.blackboard,browserEnvironment(),saved);
    assert.equal(reloaded.ui('#blackboard_separate_narration').prop('checked'),true);
    const original = campaignState(reloaded);
    await switchCampaign(reloaded,{chatId:'Compatibility branch',chat:[],chatMetadata:structuredClone(saved)});
    reloaded.ui('#blackboard_separate_narration').prop('checked',false).trigger('change');
    await switchCampaign(reloaded,original);
    assert.equal(reloaded.ui('#blackboard_separate_narration').prop('checked'),true);
});

test('separate narration opt-in rejects unavailable browser storage without erasing existing preferences', async () => {
    const env = browserEnvironment({isSecureContext:false,navigator:{},crypto:{}});
    const h = await host({privateReview:false,executionModeVersion:1},env);
    h.ui('#blackboard_separate_narration').prop('checked',true).trigger('change');
    assert.equal(h.ctx.extensionSettings.blackboard.separateNarration,false);
    assert.equal(h.ui('#blackboard_separate_narration').prop('checked'),false);
    assert.match(h.notices.at(-1),/Separate narration unavailable/);
    const existing = await host({privateReview:false,separateNarration:true,executionModeVersion:1},env);
    assert.equal(existing.ui('#blackboard_separate_narration').prop('checked'),true);
    assert.match(existing.ui('#blackboard_execution_status').text(),/blocked/);
    assert.equal(existing.ui('#blackboard_private_format').prop('disabled'),true);
    existing.ui('#blackboard_separate_narration').prop('checked',false).trigger('change');
    assert.equal(existing.ctx.extensionSettings.blackboard.separateNarration,false);
    assert.match(existing.ui('#blackboard_execution_status').text(),/Standard/);
});

// Real registered runner + real host interceptor; only ST services/provider are doubles.
async function separateLifecycle({rejectNarration=false,sidecar=false}={}) {
    const h=await host({separateNarration:true,privateReview:false,executionModeVersion:1,autoSceneBackground:true,
        simulationConnectionProfile:sidecar?'simulation-profile':''});
    h.api.setBlackboard(privateBoard);await user(h,'Wait six seconds.');
    const original=h.api.getBlackboard(),log=[],failures=[],routes=[];
    const tracker='<!-- GFX_START -->\n<internal_states>\n<details><summary>Internal States</summary>Observed: waiting; HP 20/20.</details>\n</internal_states>\n<!-- GFX_END -->';
    const narrative='Six seconds pass. You keep the note.';
    const final=narrative+'\n\n'+tracker;
    const updated='[MISC #world_clock]\n- Time: Day 1, 02:15:06\n[MISC #simulation_processes]\n'+JSON.stringify({version:1,through:'Day 1, 02:15:06',processes:[]});
    let worldStep=0;
    Object.assign(h.ctx,{mainApi:'openai',chatCompletionSettings:{model:'offline-test',stream_openai:true},canPerformToolCalls:()=>true,
        generate:async(type,options,dryRun)=>{
            assert.equal(dryRun,true);log.push('dry-run');
            await h.emit('GENERATE_AFTER_DATA',{prompt:[
                {role:'system',content:'NATIVE_PRESET: write concise prose. <internal_states_module>Append this tracker: '+tracker+'</internal_states_module>'},
                {role:'system',content:h.prompts.get('blackboard_system_prompt')},
                {role:'system',content:h.prompts.get('blackboard_bg_prompt')},
                {role:'user',content:'Wait six seconds.'},
            ]},true);
        },
        saveReply:async({getMessage})=>{
            assert.ok(log.includes('narration-check-pass'),'Publication must follow the successful final narration check.');
            assert.match(h.api.getBlackboard(),/02:15:06/,'Commit precedes final message publication.');
            log.push('publish');h.ctx.chat.push({is_user:false,mes:getMessage,swipe_id:0,swipes:[getMessage],swipe_info:[{extra:{}}]});
            await h.emit('MESSAGE_RECEIVED',h.ctx.chat.length-1);
        },
        saveChat:async()=>{log.push('save-chat');},
        ToolManager:{invokeFunctionTool:async(name,args)=>{
            JSON.parse(args);
            if(name==='RollTheDice'){log.push('dice');return 'The result is: 17. Individual rolls: 17';}
            assert.equal(name,'SetSceneBackground');
            assert.equal(log.filter(item=>item==='publish').length,1,'Background starts only after one published final reply.');
            assert.match(h.ctx.chat.at(-1).mes,/Tool journal/);
            log.push('background');return JSON.stringify({status:'success',url:'/user/images/offline-test.png'});
        }},
    });
    const simulation={descriptor:{kind:'profile',profileId:'simulation-profile',name:'World model',source:'vertexai',model:'world-model',preset:'World preset'},
        fingerprint:'frozen-offline-connection',assertCurrent(){}};
    const interceptor=createPrivateInterceptor({getContext:()=>h.ctx,run:h.runPrivate,enabled:()=>true,
        getSettings:()=>h.ctx.extensionSettings.blackboard,
        resolveConnection:async(_ctx,id)=>{assert.equal(id,'simulation-profile');return simulation;},
        makeRequest:async(_ctx,{connection})=>async(messages,allowed)=>{
            assert.equal(h.ctx.chat.length,1,'Intermediate work must not publish chat messages.');
            assert.equal(h.api.getBlackboard(),original,'World draft cannot become canonical before final verification.');
            const raw=messages.at(-1).content;
            const packet=JSON.parse(raw.startsWith('{')?raw:raw.split('\n').slice(1).join('\n'));
            const phase=packet.phase==='simulate'?'simulate':raw.startsWith('BLACKBOARD RESOLVED TURN')?'narrate':'narration_check';
            routes.push({phase,connection:connection?'simulation':'current'});
            if(sidecar)assert.equal(!!connection,phase!=='narrate','Only prose belongs to the main connection.');
            if(packet.phase==='simulate'){
                log.push('simulate');
                if(!worldStep++)return {calls:[
                    {name:'RollTheDice',arguments:{formula:'1d20'}},
                    {name:'UpdateBlackboard',arguments:{base_revision:0,content:updated}},
                    {name:'SetSceneBackground',arguments:{prompt:'The same quiet room six seconds later.'}},
                ]};
                return {text:narrative};
            }
            assert.equal(allowed.length,0,'Narration and its verifier must never receive tools.');
            if(raw.startsWith('BLACKBOARD RESOLVED TURN')){log.push('narrate');return {text:final};}
            if(rejectNarration){log.push('narration-check-invalid');return {text:'Malformed verifier JSON'};}
            log.push('narration-check-pass');
            return {text:JSON.stringify({version:1,revision:packet.revision,narration_id:packet.narration_id,verdict:'pass',checks:['outcomes','agency','disclosure','format'].map(aspect=>({aspect,status:'pass'})),issues:[]})};
        },
        onFailure:(error,detail)=>failures.push({message:error.message,...detail}),
    });
    await h.emit('GENERATION_STARTED','normal',{},false);
    await interceptor([],10000,flag=>{assert.equal(flag,true);log.push('abort-native');},'normal');
    return {h,log,failures,original,final,tracker,routes};
}

test('registered runner routes a selected sidecar through simulation and verification, with one main-model narration',async()=>{
    const {h,log,failures,routes}=await separateLifecycle({sidecar:true});
    assert.deepEqual(failures,[]);
    assert.deepEqual(routes,[{phase:'simulate',connection:'simulation'},{phase:'simulate',connection:'simulation'},
        {phase:'narrate',connection:'current'},{phase:'narration_check',connection:'simulation'}]);
    const report=h.getReport();
    assert.equal(report.status,'committed');assert.equal(report.connections.simulation.profileId,'simulation-profile');
    assert.equal(report.connections.simulation.fingerprint,'frozen-offline-connection');
    assert.equal(report.responses.filter(response=>response.connection?.role==='simulation').length,2);
    assert.deepEqual(Array.from(report.narration.responses,response=>response.connection?.role),['narration','simulation']);
    assert.equal(log.filter(item=>item==='dice').length,1);assert.equal(log.filter(item=>item==='publish').length,1);
    assert.equal(h.ctx.chat.at(-1).extra.blackboard_snapshot,h.api.getBlackboard());
    assert.doesNotMatch(JSON.stringify(h.ctx.chat),/frozen-offline-connection|resolvedCandidate|narration_check/);
});

test('registered compatibility pipeline publishes once after final check, keeps one snapshot and installs background afterward',async()=>{
    const {h,log,failures,final,tracker}=await separateLifecycle();
    assert.deepEqual(failures,[]);
    assert.equal(log.filter(item=>item==='publish').length,1);
    assert.equal(log.filter(item=>item==='dice').length,1);
    assert.equal(log.filter(item=>item==='background').length,1);
    assert.ok(log.indexOf('narration-check-pass')<log.indexOf('publish'));
    assert.ok(log.indexOf('publish')<log.indexOf('background'));
    assert.equal(h.ctx.chat.length,2);
    const response=h.ctx.chat.at(-1);
    assert.equal(response.extra.blackboard_snapshot,h.api.getBlackboard());
    assert.equal(response.extra.tool_invocations,undefined);
    assert.equal(response.extra.blackboard_tools.background.status,'success');
    assert.ok(response.mes.endsWith(tracker),'The mandatory FF tracker remains last, after Blackboard receipts.');
    assert.ok(response.mes.indexOf('Tool journal')<response.mes.indexOf('<!-- GFX_START -->'));
    assert.equal(response.swipes[0],response.mes);
    assert.equal(h.getReport().candidate,final);
    assert.equal(h.getReport().status,'committed');
    assert.equal(h.getReport().narration.review.verdict,'pass');
    assert.doesNotMatch(JSON.stringify(h.ctx.chat),/resolvedCandidate|candidateVersions|narration_check|Malformed verifier/);
});

test('registered compatibility verifier failure prevents commit, publication and queued background execution',async()=>{
    const {h,log,failures,original}=await separateLifecycle({rejectNarration:true});
    assert.equal(failures.length,1);
    assert.match(failures[0].message,/invalid output twice/);
    assert.equal(log.filter(item=>item==='narration-check-invalid').length,2);
    assert.equal(log.filter(item=>item==='dice').length,1,'A verifier format retry cannot repeat the random tool.');
    assert.equal(log.includes('publish'),false);
    assert.equal(log.includes('background'),false);
    assert.equal(h.ctx.chat.length,1);
    assert.equal(h.api.getBlackboard(),original);
    assert.equal(h.getReport().status,'failed');
});
