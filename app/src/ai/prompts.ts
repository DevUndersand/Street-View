/**
 * Central LLM prompt templates.
 *
 * Every prompt sent to a model lives in `config/prompts.json` (system prompts,
 * repair notes and shared prompt text). Code renders the templates with
 * `<<variable>>` placeholders; literal `{{city}}` tokens stay untouched for the
 * city-tag system. `config/settings.json` holds default engine, role-play and
 * UI settings.
 */
import promptsConfig from '../../config/prompts.json';
import appSettings from '../../config/settings.json';

export type PromptVars = Record<string, string | number>;

/** Replace `<<name>>` placeholders with variable values (leaves `{{city}}` alone). */
export function renderPrompt(template: string, vars: PromptVars = {}): string {
  return template.replace(/<<([a-zA-Z0-9_]+)>>/g, (match, key: string) => {
    const value = vars[key];
    return value === undefined ? match : String(value);
  });
}

export const PROMPTS = promptsConfig;
export const APP_SETTINGS = appSettings;

export function characterContentRule(nsfw: boolean): string {
  return nsfw ? PROMPTS.character.contentRules.mature : PROMPTS.character.contentRules.pg13;
}
