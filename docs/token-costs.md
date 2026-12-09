# MCP token cost report — cozy_cottage.mcstructure

Structure: 32×15×21, **1796 non-air blocks**, 91 distinct block states.
Token counts are estimates (BPE-like splitter, ≈2.53 chars/token on our scripts). Ratios are reliable; absolute numbers are ±15%.

## 1. Output tokens to describe the build (what Claude has to generate)

| Format | est. tokens | tokens/block | our saving |
|---|---:|---:|---:|
| mcb script via `build` (this project) | 2,131 | 1.19 | — |
| Compact list (palette + x,y,z,i per block) | 13,833 | 7.70 | 84.6% |
| Bedrock /setblock commands | 32,500 | 18.10 | 93.4% |
| JSON object per block (naive MCP tool) | 77,049 | 42.90 | 97.2% |

## 2. Actual MCP session cost for this build

| Tool | calls | output tok (args) | input tok (results) |
|---|---:|---:|---:|
| build | 7 | 2,254 | 242 |
| view | 3 | 19 | 287 |
| file | 1 | 7 | 41 |
| snapshot | 1 | 10 | 422 |
| **total** | 12 | **2,290** | **992** |

- Tool definitions (5 tools, sent as context each request, prompt-cacheable): **≈1,766 tokens** (4511 chars).
- Snapshot images: 1 × ≈410 tokens (640×480). Text views cost ≈218 tokens for a summary.
- Reading the model back as a block dump would cost ≈13,833 tokens; `view summary` costs ≈218 (98.4% less).

## 3. End-to-end (build + one verification read + tool schema)

- This project: ≈5,048 tokens (2,290 out + 992 in + 1,766 schema)
- Naive per-block JSON tool + full read-back: ≈90,882 tokens
- **Saving: 94.4%** (output tokens alone: 97.2%). Output tokens are also the slow and more expensive kind, so the real saving in time and cost is larger than the token percentage.

## Notes

- A first attempt hit a DSL bug (case-insensitive aliases: `S` and `s` collided). It cost ≈2,170 output + ≈927 input tokens (7 calls) before the fix. Even counting that, the total stays ≈8,145 tokens (91.0% below the naive approach).
- Errors come back as one line per failing command with suggestions, so a fix costs only a short re-send, not the whole structure.
- Where the saving comes from: one `fill`/`walls`/`roof` line replaces tens to hundreds of blocks; `pal` aliases avoid repeating long names and states; Java-style `facing=` replaces raw Bedrock states; fences, panes, walls, stair corners and door/bed halves are derived automatically; verification uses text summaries and ASCII layers instead of reading blocks back.
- Tool definitions are a fixed ≈1.6k tokens per request but are identical every turn, so prompt caching makes repeat requests cheap.
