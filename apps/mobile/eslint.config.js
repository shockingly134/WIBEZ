// Expo's recommended rules. `expo lint` used to prompt to install these
// interactively, which meant `pnpm lint` could never finish.
const expo = require("eslint-config-expo/flat");

module.exports = [
  ...expo,
  { ignores: ["dist/**", ".expo/**", "node_modules/**", "src/animations/*.json"] },
];
