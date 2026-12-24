import enUS from "./en-US";
import { MODULES } from "src/modules/index.js";

/** `messages` with the text of each module under its id. */
const withModules = (locale, messages) => ({
  ...messages,
  ...Object.fromEntries(MODULES.map((module) => [module.id, module.messages[locale]])),
});

export default {
  "en-US": withModules("en-US", enUS),
};
