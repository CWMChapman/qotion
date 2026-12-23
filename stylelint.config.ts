import type { Config } from "stylelint";

// team-notes-coding §9: colours only through tokens; BEM class names prefixed by component.
const config: Config = {
  extends: ["stylelint-config-standard"],
  // CI lints after a build; the built CSS is not ours to check.
  ignoreFiles: ["**/dist/**"],
  rules: {
    "selector-class-pattern": [
      "^[a-z][a-z0-9]*(-[a-z0-9]+)*(__[a-z0-9]+(-[a-z0-9]+)*)?(--[a-z0-9]+(-[a-z0-9]+)*)?$",
      { message: "classes are kebab-case BEM: block__element--modifier" },
    ],
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": ["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color"],
  },
  overrides: [
    {
      files: ["apps/web/src/styles/tokens*.css"],
      rules: { "color-no-hex": null, "function-disallowed-list": null, "color-named": null },
    },
  ],
};

export default config;
