"""Harbor agent: Harbor 0.28.0's built-in Pi adapter, plus the Copperline router plugin.

Harbor's Pi adapter only passes its own --extension files, so this subclass
1. uploads the plugin (src/ + policy.json) into the task container,
2. writes Pi settings with slower agent-level retries (free-tier rate limits),
3. adds `--extension /tmp/copperline-router/src/index.ts` to the pi command.

ROUTER_MODE (auto|off) and ROUTER_ENGINE (rules|llm) come from `--ae`.
In "off" mode the plugin only paces requests and logs usage; the model stays pinned.
"""

import json
from pathlib import Path

from harbor.agents.installed.pi import Pi

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
REMOTE = "/tmp/copperline-router"
SETTINGS = {"retry": {"enabled": True, "maxRetries": 8, "baseDelayMs": 10000, "maxAgentDelayMs": 70000, "provider": {"maxRetries": 6, "maxRetryDelayMs": 75000}}}


class CopperlinePi(Pi):
    async def install(self, environment) -> None:
        await super().install(environment)
        files = [PLUGIN_ROOT / "policy.json", *sorted((PLUGIN_ROOT / "src").glob("*.ts"))]
        await self.exec_as_root(environment, command=f"mkdir -p {REMOTE}/src")
        for f in files:
            rel = f.relative_to(PLUGIN_ROOT).as_posix()
            await environment.upload_file(f, f"{REMOTE}/{rel}")
        await self.exec_as_root(environment, command=f"chmod -R a+rX {REMOTE}")
        settings = json.dumps(SETTINGS).replace("'", "'\\''")
        await self.exec_as_agent(
            environment,
            command=f"mkdir -p ~/.pi/agent && printf '%s' '{settings}' > ~/.pi/agent/settings.json",
        )

    def build_cli_flags(self) -> str:
        base = super().build_cli_flags()
        return f"{base} --extension {REMOTE}/src/index.ts".strip()
