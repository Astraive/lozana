import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ["dist/", "node_modules/"],
  },
  {
    plugins: {
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "jsx-a11y/label-has-associated-control": [
        "error",
        {
          labelComponents: ["Label"],
          controlComponents: ["Input", "Select", "Textarea"],
          assert: "either",
          depth: 3,
        },
      ],
      "jsx-a11y/control-has-associated-label": [
        "error",
        {
          controlComponents: ["Button", "IconButton", "ToggleButton", "Select"],
          labelAttributes: ["label", "aria-label", "aria-labelledby"],
          ignoreElements: [
            "audio",
            "canvas",
            "embed",
            "input",
            "textarea",
            "tr",
            "video",
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/test/dropdown-trigger-ref.test.tsx",
      "src/test/trigger-render-props.test.tsx",
    ],
    rules: {
      // Base UI render={<Button />} / render={<button />} elements receive their
      // accessible text children from the enclosing Trigger component at runtime.
      "jsx-a11y/control-has-associated-label": "off",
    },
  }
);
