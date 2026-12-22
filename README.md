# Simulation Blackboard

Simulation Blackboard gives SillyTavern roleplay a structured, persistent record
of the world for each chat. It asks the model to establish relevant locations,
inventories, NPC plans and deadlines before they affect a player action. The model
updates those facts as time passes and narrates what the character can perceive.

![Simulation Blackboard's Control Panel beside the Objective Blackboard inspector](docs/simulation-blackboard.png)

## Install

Requires **SillyTavern 1.19.0 or newer**. The extension runs in the browser using
the standard SillyTavern host.

- **Git:** Open **Extensions → Install extension**, paste this repository's URL,
  install for the current user and reload SillyTavern. The host needs Git.
- **ZIP:** Extract the included `Extension-Blackboard` folder into
  `SillyTavern/data/default-user/extensions/` (or your user's extension directory).
  Keep `manifest.json` directly inside `Extension-Blackboard`. Reload SillyTavern.

Finish or export any paused private turn before replacing extension files.
See [SillyTavern's extension installation guide](https://docs.sillytavern.app/extensions/).

## Enable and play

**Simulation and automatic scene backgrounds start off on a fresh install.**
Existing installations keep their saved global and chat-specific settings.

1. Open **Extensions → Simulation Blackboard → Open control panel**. To enable a
   single saved chat, select **This chat** under **Settings for**. To enable
   simulation for chats that inherit shared settings, select **Global defaults**.
2. Turn on **Enable Simulation Blackboard**. Keep **Auto-inject instructions &
   board** on for normal play and private preparation.
3. In SillyTavern, select a **Chat Completion** model and configuration that support
   tools, and enable **function calling**. For Claude, Google AI Studio and
   Google Vertex AI, also enable **Use system prompt**.
4. Choose a game system and fidelity. Use **Universal** for your own rules or
   select D&D 5e, Call of Cthulhu 7e, Pathfinder 2e Remaster, GURPS 4e, Cyberpunk RED,
   Vampire: The Masquerade V5 or Savage Worlds Adventure Edition. Supply the
   character sheet and any campaign-specific rules in the chat context.
5. Send a player action. The model uses `UpdateBlackboard` to save the world
   state. Open **Objective Blackboard** from the wand menu or with `/bb` to see it.

**This chat** starts with a copy of the global settings and saves changes for
that chat. Switching back to **Global defaults** keeps the chat's saved preferences
available for later use.

Choose **Low**, **Mid**, **High**, **Ultra** or **Custom** to control the board's
token budget and how much of the surrounding world the model prepares. Optional
campaign direction settings shape relationships, world style, tone and narration.

## Inspect and edit the board

Use the inspector's search and block links to navigate. Edit a block with its
pencil button or edit the complete source under **Full text**. **Save changes**
validates and commits the draft. The inspector exposes hidden world facts.

With **Automatic history rollback**, the board can restore available snapshots
when you delete messages, swipe or branch. The saved board and snapshots travel
with the chat. Model updates remain subject to the model's ability to follow the
instructions and preserve established facts.

## Optional features

- **Built-in dice.** The model uses `RollBlackboardDice`. Open **Blackboard Dice**
  from the wand menu for the manual roller, which also works with simulation off.
  It supports formulas such as `1d20+5`, advantage and disadvantage, and numeric
  or symbolic custom faces. The extension works without D&D Dice and keeps
  older `RollTheDice` receipts readable.
- **Contextual choice rolls.** Let the model roll for meaningful open decisions,
  such as an NPC's reaction, after considering established facts and motives.
- **Automatic scene backgrounds.** Enable the separate switch and configure
  SillyTavern's Image Generation extension and function calling. Image generation
  can incur charges with paid backends and works independently of simulation.
  [Image Generation setup](https://docs.sillytavern.app/extensions/stable-diffusion/)
- **Private Turns.** Prepare and review the board before publishing the answer.
  **Light** combines detection into one pass, then corrects findings. **Heavy**
  checks several aspects independently, with targeted repairs and verification.
  Both add requests and waiting time.
- **Separate narration.** Prepare the world before writing a tool-free reply with
  the active preset. You can use it with or without Private Turns. Choose a saved
  **Simulation connection** in Connection Manager to use a different Chat
  Completion model for world preparation and checks while the current connection
  writes the reply. The saved profile needs a model, completion preset and working
  credentials. The Control Panel can save the profile key in SillyTavern's key store.

## Private execution and recovery

Private Turns and Separate narration require auto-injection, a single-character
Chat Completion chat and browser support for Web Locks, IndexedDB and Web Crypto.
Use a secure browser context such as localhost on the server or trusted HTTPS on
a LAN device. Private replies are displayed after preparation is complete.

If a turn pauses after a provider error, use **Resume** in the original chat with
its original settings. The checkpoint keeps completed work and confirmed rolls.
Use **Discard draft** to abandon the turn. Private checkpoints live in this
browser's storage for the current site address. Review exported reports for
hidden world facts and conversation content before sharing them.

## Troubleshooting

- **Setup required:** enable function calling and any required system prompt
  setting. The setup panel can recheck the configuration and resume generation.
- **Board stays empty:** check that simulation and auto-injection are on for the
  current chat. Look for a successful `UpdateBlackboard` tool result.
- **Continue is unavailable:** use a new message or **Regenerate** while
  simulation is active. SillyTavern skips the required tools on **Continue**.
- **Provider rate limit:** keep the checkpoint, wait for the provider, then use
  **Resume**.

## Project links

- [Changelog](CHANGELOG.md)
- [Instruction sources](prompts/README.md)
- [AGPL-3.0 license](LICENSE)
