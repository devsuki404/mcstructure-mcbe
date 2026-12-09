# MCStructure Studio

Build Minecraft Bedrock structures by chatting with an AI assistant. MCStructure Studio is an MCP server plus a
3D viewer in your browser. You describe a house, a castle or a whole village, the AI builds it with a short
script, you watch it appear live, and you get a `.mcstructure` or `.mcworld` file you can load in Minecraft.

It works with any app that supports MCP: Claude Code, Claude Desktop, Google Antigravity, Cursor, VS Code,
Windsurf, Codex and others.

**Online studio:** https://devsuki404.github.io/mcstructure-mcbe/ walks you through the setup, checks that your AI
app is connected, and then shows your builds live. The server still runs on your computer.

![A medieval house built with MCStructure Studio](docs/styled_house_medieval.jpg)

## Features

- **Low token use.** The AI writes a compact build script instead of one call per block. A 1,800 block cottage
  costs about 2,000 output tokens, around 97% less than a block-by-block tool.
- **Live 3D viewer** with real Minecraft textures. Every build shows up in the browser as it happens.
- **Built-in checker** that catches floating blocks, broken doors, missing roof halves and similar mistakes.
- **Templates and styles:** windows, doors, furniture, trees and whole buildings (tavern, chapel, windmill and
  more), plus style palettes such as cottage, medieval, nordic, japanese and desert.
- **Worlds:** terrain, rivers, forests, roads and villages, exported as a `.mcworld` you can open in Minecraft.
- **Editor in the viewer:** place, delete, box fill, replace and leave notes for the AI to act on.

## Requirements

- [Node.js](https://nodejs.org) 18 or newer
- [Git](https://git-scm.com)
- Minecraft Bedrock Edition, to use the results in game

## Install

```
git clone https://github.com/devsuki404/mcstructure-mcbe.git
cd mcstructure-mcbe
npm install
```

`npm install` also downloads the block textures (about 25 MB) from Mojang's official
[bedrock-samples](https://github.com/Mojang/bedrock-samples) repository. If that step fails, run `npm run setup`.

Check that it works:

```
npm start
```

Open http://localhost:3517. You should see the viewer. Stop it with `Ctrl+C` before connecting your AI app,
because the MCP server starts its own viewer on the same port.

## Connect your AI app

The server runs with `node <path-to-folder>/mcp/server.js`. Replace `<path-to-folder>` below with the full path
of the folder you cloned, for example `C:/Users/you/mcstructure-mcbe` or `/home/you/mcstructure-mcbe`. Forward
slashes work on Windows too.

After connecting, restart the app if needed and open http://localhost:3517 to watch the builds. You can also use
the [online studio](https://devsuki404.github.io/mcstructure-mcbe/), which shows a live connection check: server
found, AI app connected, first tool call verified.

### Claude Code

Open Claude Code inside the project folder. It reads the included `.mcp.json` and asks you to approve the
`mcstructure` server. Nothing else to do.

To use it from any folder instead:

```
claude mcp add mcstructure --scope user -- node <path-to-folder>/mcp/server.js
```

### Claude Desktop

Open Settings, then Developer, then Edit Config. Add this to `claude_desktop_config.json` and restart
Claude Desktop:

```json
{
  "mcpServers": {
    "mcstructure": {
      "command": "node",
      "args": ["<path-to-folder>/mcp/server.js"]
    }
  }
}
```

### Google Antigravity

Open the agent panel menu, choose MCP Servers, then Manage MCP Servers, then View raw config. Add the same
block to `mcp_config.json`:

```json
{
  "mcpServers": {
    "mcstructure": {
      "command": "node",
      "args": ["<path-to-folder>/mcp/server.js"]
    }
  }
}
```

### Cursor, Windsurf, Gemini CLI and other apps

Most apps use the same `mcpServers` format shown above. Put it in the app's MCP config file:

| App | Config file |
|---|---|
| Cursor | `~/.cursor/mcp.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Gemini CLI | `~/.gemini/settings.json` |

### VS Code (GitHub Copilot agent mode)

Create `.vscode/mcp.json` in your workspace:

```json
{
  "servers": {
    "mcstructure": {
      "type": "stdio",
      "command": "node",
      "args": ["<path-to-folder>/mcp/server.js"]
    }
  }
}
```

### Codex CLI

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.mcstructure]
command = "node"
args = ["<path-to-folder>/mcp/server.js"]
```

The viewer also has a **Connect** tab that shows these settings with your real folder path filled in.

## Start building

Open http://localhost:3517, then ask your AI app something like:

- "Build a small cozy cottage with a garden and a chimney."
- "Make a medieval watchtower on a rocky hill, style medieval."
- "Create a 256 by 256 world with a river, a forest and a small village, then save it as a .mcworld."
- "Look at the notes I left in the viewer and fix those parts."

When the build is done, ask the AI to save it. Files go to the `output/` folder. You can also use **Save** or
**Download** in the viewer.

## Use your build in Minecraft

**Structure files (`.mcstructure`)**

1. In a world with cheats on, get a Structure Block with `/give @s structure_block`.
2. Place it, set the mode to **Load**, press **Import** and pick your file.
3. Press **Load**.

You can also copy the file into a behavior pack's `structures/` folder and run `/structure load <name> ~ ~ ~`.

**World files (`.mcworld`)**

Double-click the file to import it into Minecraft. If nothing happens, ask the AI to save the world with
`install=true`, which copies it straight into your Minecraft worlds folder (do this while the game is on the
main menu).

## The viewer

| Area | What it does |
|---|---|
| Top bar | Pick a model, change the camera angle, open, save, download, take a screenshot |
| Left panel | Models in the session, saved files, and every block used (untick to hide a block) |
| Tools on the left of the 3D view | Orbit `Q`, Inspect `V`, Place `B`, Delete `D`, Pick `I`, Box `F`, Replace `R`, Template `T`, Note `N`, Undo `Ctrl+Z` |
| Layers (bottom right) | Show only a range of heights, to look inside a building |
| Activity tab | Live feed of every build |
| Editor tab | Brush, box mode, templates, block states and notes for the AI |
| Console tab | Run build scripts yourself |
| Connect tab | Setup instructions for your AI app |

Drag a `.mcstructure` file onto the 3D view to open it.

## Build scripts

The AI builds with a short script language called mcb. You can also type scripts in the Console tab.

```
new cottage
style cottage
fill 0 0 0 8 0 6 F
walls 0 1 0 8 4 6 W
frame 0 1 0 8 4 6 P every=4
set spruce_door[facing=north] 4,1,0
roof 0 0 8 6 5 R over=1 pitch=2 edge=E
tpl window_framed 2 2 0 facing=n
```

Fences, walls, glass panes and stair corners connect by themselves. The full command list is in the Console tab
under Script reference. More detail:

- [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md): how to make builds look good
- [docs/BUILDING_RULES.md](docs/BUILDING_RULES.md): rules the checker enforces
- [docs/WORLD_GUIDE.md](docs/WORLD_GUIDE.md): terrain, forests, roads and villages
- [docs/token-costs.md](docs/token-costs.md): token use compared with other approaches
- [examples/](examples/): complete build scripts for houses and worlds

## MCP tools

| Tool | Purpose |
|---|---|
| `build` | Run an mcb script. Hundreds of blocks per call. |
| `view` | Text views: summary, layers, side views, region list, checker, notes, guide |
| `blocks` | Look up block names and valid states |
| `file` | List, load and save `.mcstructure` and `.mcworld` files |
| `snapshot` | Take a picture from the open viewer tab |

## Commands

| Command | What it does |
|---|---|
| `npm start` | Start only the viewer at http://localhost:3517 |
| `npm run mcp` | Start the MCP server and the viewer (this is what AI apps run) |
| `npm run setup` | Download the block textures again |
| `npm test` | Run the tests |

Set the environment variable `MCB_PORT` to use a different port. If a viewer is already running on the port, a
new MCP server sends its work to that viewer, so your browser and your AI always share one session.

## Project layout

```
core/        build engine: file format, block data, script language, worlds (runs in Node and the browser)
mcp/         MCP server, HTTP API and live updates
web/         the 3D viewer
templates/   prefab parts and buildings
examples/    example build scripts and finished structures
docs/        guides and images
scripts/     helper scripts (texture download, world analyzer, block data generator)
test/        tests
```

## Troubleshooting

- **The viewer says block textures are missing.** Run `npm run setup`, then reload the page.
- **The AI app cannot start the server.** Check that `node --version` works in a terminal and that the path in
  your config points to `mcp/server.js` inside the cloned folder.
- **Port 3517 is already in use.** Another copy is running. That is fine: the new server shares the running
  viewer. To use another port, set `MCB_PORT`.
- **Snapshots do not work.** Keep the viewer tab open in your browser. The snapshot tool renders from it.
- **The online studio cannot find the server.** Make sure your AI app is running (or run `npm start`), update with
  `git pull` (version 0.4.0 or newer is needed), and use Chrome, Edge or Firefox. If the browser asks to let the
  site use apps on your computer, choose Allow. Safari does not allow this connection; use http://localhost:3517.

## License

MIT. See [LICENSE](LICENSE).

Minecraft textures are not included in this repository. They are downloaded from Mojang's
[bedrock-samples](https://github.com/Mojang/bedrock-samples) repository and remain the property of Mojang.
This project is not affiliated with or endorsed by Mojang or Microsoft.
