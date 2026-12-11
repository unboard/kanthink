import { describe, expect, it } from 'vitest';
import { syntaxError } from '@/lib/playground/syntaxCheck';

/**
 * A build is checked for code that won't compile before it's saved. Both cases
 * below are real Gemini 4 Neon builds that saved as white screens: one quote left
 * unescaped in JSON mode ended the code string mid-attribute, and one "\n" escape
 * came out as a literal "n", gluing two statements together.
 */
describe('syntaxError', () => {
  it('passes a normal app', () => {
    const code = `import React, { useState } from 'react';
export default function App() {
  const [n, setN] = useState(0);
  return <button className="p-2" onClick={() => setN(n + 1)}>Tapped {n}</button>;
}`;
    expect(syntaxError(code)).toBeNull();
  });

  it('catches code cut off mid-attribute', () => {
    const code = `function Star({ size = 28 }) {
  return (
    <svg
      width={size}
      fill=`;
    expect(syntaxError(code)).not.toBeNull();
  });

  it('catches a newline escape that came out as a letter', () => {
    const code = `function Clock() {
  const a = useRef(1);n  const b = useRef(2);
  return null;
}`;
    expect(syntaxError(code)?.line).toBe(2);
  });
});
