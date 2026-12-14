# Pi slash-command compatibility

**Status: current source behavior; installed command catalogs are dynamic.**
This matrix classifies Nimrod-owned Pi interception and agent-advertised command
classes. It is not an exhaustive list of commands supplied by every installed
Pi extension, prompt template or skill.

Canonical behavior: [Pi transport](../../features/references/pi-transport.md),
[composer](../../features/references/composer.md), [MCP
inspector](../../features/references/mcp-inspector.md), and
[`src/pi/view-policy.ts`](../../../../src/pi/view-policy.ts).

## Catalog provenance

Nimrod contributes `/name` and `/compact` completion metadata, then merges
only Pi-reported invocable skills. Suggestions insert text only. The required [command port](../../features/references/session-commands.md) now
owns registered composer validation, invocation and Command cards. Pi waits for
main-agent idle/configuration readiness; every accepted invocation retains a
command transition even when it expands into native agent work. The shared global/project acceptance
preference defaults to Tab only, leaving Enter to normal Pi submission; Tab or
Enter also accepts incomplete/arrow-selected suggestions but exact names submit directly. That remains the
native execution mechanism for dynamic commands, behind the required port rather
than an ordinary Send lifecycle. Unknown/unadvertised commands reject locally.

## Matrix

| Command/class | Discovery | Execution | Nimrod UI/state impact | Adapter/status | Evidence |
| --- | --- | --- | --- | --- | --- |
| `/name [name]` | Nimrod completion entry; Pi command semantics | Pi naming RPC; bare command collects a name | Authoritative rename updates session title/history; no Send navigation | Pi-specific presentation/submission handling; not a Nimrod Rename action | Source/fixtures; native acceptance follows general Pi status |
| `/compact [focus]` | Nimrod completion entry | Intercepted to Pi's supported compact RPC at authoritative idle | Compaction activity/input lock, context/history changes and Status-area updates | Concrete Pi adapter required because compaction has lifecycle beyond ordinary prompt submission | Source/fixtures; live compaction requires explicit authorization |
| `/mcp` and subcommands | Omitted | Rejected locally | Draft retained; use **MCP servers…** for inspection | No composer dispatch; Pi’s internal status query is inspector-owned | Source/fixtures |
| Extension command or prompt template | Pi-reported dynamic catalog | Not exposed or dispatched | None | Out of scope | Use the Pi CLI/TUI |
| Skill command | Pi-reported dynamic catalog | Normal Pi command submission | Skill disclosure/turn presentation when Pi reports invocation | Generic pass-through plus Pi skill presentation | Source/fixtures; installed skills vary |
| Unsupported session-management commands (`/resume`, `/delete`, `/new`, `/fork`, `/clone`, `/tree`, `/reload`, `/quit`) | May be typed regardless of suggestions | Rejected locally | None; draft retained | Deliberate safety boundary—use Nimrod project/session controls, not action substitution | Source/fixtures |

## Audit requirements

- Capture the actual Pi-reported catalog for the tested installation.
- Verify rename and compaction through authoritative Pi snapshots/events.
- Verify native skill invocation and turn handoff separately from discovery.
- Keep `/name` and `/compact` behavior distinct from similarly named Nimrod
  actions.

