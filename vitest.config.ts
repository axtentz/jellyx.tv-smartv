import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const fromRoot = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@jellyx/core": fromRoot("./packages/core/src/index.ts"),
      "@jellyx/platform": fromRoot("./packages/platform/src/index.ts"),
      "@jellyx/jellyfin": fromRoot("./packages/jellyfin/src/index.ts"),
      "@jellyx/player": fromRoot("./packages/player/src/index.ts"),
      "@jellyx/ui": fromRoot("./packages/ui/src/index.ts"),
      "@jellyx/spec": fromRoot("./spec"),
      spec: fromRoot("./spec"),
    },
  },
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "spec/**/*.test.ts"],
    passWithNoTests: true,
  },
});

