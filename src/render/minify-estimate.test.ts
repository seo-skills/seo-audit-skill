import { describe, it, expect } from 'vitest';
import { minifiedLength, minifiableChars, MAX_MINIFY_CHARS } from './minify-estimate.js';

describe('minifiedLength (js)', () => {
  it('keeps already minified code whole', () => {
    const code = 'function a(b,c){return b+c}var d=a(1,2);console.log(d);';
    expect(minifiedLength(code, 'js')).toBe(code.length);
  });

  it('drops comments and indentation, and keeps the space between two words', () => {
    const code = [
      '/* A licence-style header',
      ' * over several lines */',
      'function add(first, second) {',
      '  // the sum',
      '  return first + second;',
      '}',
    ].join('\n');
    expect(minifiedLength(code, 'js')).toBe('function add(first,second){return first+second;}'.length);
  });

  it('keeps whitespace inside strings and template literals', () => {
    const code = "var s = 'a   b';\nvar t = `x   ${s}   y`;";
    expect(minifiedLength(code, 'js')).toBe("var s='a   b';var t=`x   ${s}   y`;".length);
  });

  it('reads a template literal nested in another, as bundlers write them, and finds nothing to remove', () => {
    // From a bundle: the inner backtick ended the outer literal, and the // of
    // the URL then read as a comment up to the end of a very long line
    const code = 'let u=(e,t)=>`${e?`?q=${encodeURIComponent(t)}`:``}#//x  y`,v={a:`https://a.dev/${u(1,{b:`}`})}`};run(v);';
    expect(minifiedLength(code, 'js')).toBe(code.length);
  });

  it('still drops comments and indentation after and inside template expressions', () => {
    const code = 'const a = `x ${ f( { b: 1 } ) }  y`;\n// a note\nconst c = `z`;\n';
    expect(minifiedLength(code, 'js')).toBe('const a=`x ${f({b:1})}  y`;const c=`z`;'.length);
  });

  it('reads a slash after an operator or keyword as a regular expression, not a comment', () => {
    const code = 'var r = /a\\/\\/ b/g;\nreturn /[/]  x/.test(s)';
    expect(minifiedLength(code, 'js')).toBe('var r=/a\\/\\/ b/g;return/[/]  x/.test(s)'.length);
  });

  it('keeps the space that stops two plus signs merging', () => {
    expect(minifiedLength('a + +b', 'js')).toBe('a+ +b'.length);
  });
});

describe('minifiedLength (css)', () => {
  it('keeps descendant combinators and value separators', () => {
    const css = '.nav  a:hover {\n  margin: 0 auto;\n  color : red ;\n}\n';
    expect(minifiedLength(css, 'css')).toBe('.nav a:hover{margin:0 auto;color:red;}'.length);
  });

  it('drops comments but keeps quoted text', () => {
    const css = '/* theme */\n.a::before { content: "  two  spaces  "; }';
    expect(minifiedLength(css, 'css')).toBe('.a::before{content:"  two  spaces  ";}'.length);
  });

  it('keeps the space before a parenthesis in a media query', () => {
    const css = '@media screen and (max-width: 600px) { .a { b: c } }';
    expect(minifiedLength(css, 'css')).toBe('@media screen and (max-width:600px){.a{b:c}}'.length);
  });
});

describe('minifiableChars', () => {
  it('is the characters a minifier would remove', () => {
    expect(minifiableChars('a {  color: red;  }', 'css')).toBe('a {  color: red;  }'.length - 'a{color:red;}'.length);
    expect(minifiableChars('a{color:red}', 'css')).toBe(0);
  });

  it('does not read a file over the per-file limit', () => {
    expect(minifiableChars(' '.repeat(MAX_MINIFY_CHARS + 1), 'js')).toBeNull();
  });
});
