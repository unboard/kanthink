import { parse } from '@babel/parser';

/**
 * Whether a build's code will even compile, checked before it's saved.
 *
 * The app runs through Babel in the browser (react preset, module), so this parses
 * with the same parser and the same grammar: what fails here fails there, as a white
 * screen. Only syntax is checked: a missing variable or a bad import is a runtime
 * matter, and the running app reports those itself.
 *
 * The case this exists for: Gemini's JSON mode keeps every reply valid JSON, so when
 * a model forgets to escape one quote inside the code string (`fill="none"`), the
 * decoder reads that quote as the end of the string and carries on with the next
 * field. The JSON parses, the code stops mid-attribute, and the app saved on top of a
 * working one crashes on load.
 */
export function syntaxError(code: string): { message: string; line: number } | null {
  try {
    parse(code, {
      sourceType: 'module',
      plugins: ['jsx'],
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      errorRecovery: false,
    });
    return null;
  } catch (err) {
    const e = err as { message?: string; loc?: { line?: number } };
    return { message: String(e.message ?? 'Unparseable code').slice(0, 200), line: e.loc?.line ?? 0 };
  }
}
