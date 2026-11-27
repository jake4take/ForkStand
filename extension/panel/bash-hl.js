// Лёгкая подсветка bash/cast для полей шагов во вкладке «Scripts».
// Не полноценный парсер: комментарии, строки, переменные, ключевые слова, команды, флаги, hex и числа.

const KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'until', 'case', 'esac',
  'function', 'return', 'exit', 'local', 'export', 'readonly', 'set', 'unset', 'shift', 'break', 'continue',
]);
// Переменные окружения и специальные — не помечаем как неизвестные
const ENV_OK = new Set(['HOME', 'PATH', 'USER', 'PWD', 'SHELL', 'TMPDIR', 'RANDOM', 'SECONDS', 'LINENO', 'IFS', 'OLDPWD']);

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const span = (cls, text) => `<span class="sh-${cls}">${esc(text)}</span>`;

/** Имена, которые скрипт определяет сам: NAME=…, for NAME in, read NAME, local/export NAME. */
export function assignedNames(text) {
  const names = new Set();
  const add = (re) => {
    for (const m of text.matchAll(re)) names.add(m[1]);
  };
  add(/(?:^|[\s;&|(])(?:local\s+|export\s+|readonly\s+|declare\s+(?:-\w+\s+)*)?([A-Za-z_]\w*)=/g);
  add(/\bfor\s+([A-Za-z_]\w*)\s+in\b/g);
  for (const m of text.matchAll(/\bread\s+(?:-\w+\s+)*([A-Za-z_][\w\s]*)/g)) m[1].split(/\s+/).forEach((n) => n && names.add(n));
  return names;
}

function varToken(raw, known) {
  const name = raw.match(/^\$\{?([A-Za-z_]\w*)/)?.[1];
  if (!name || !known) return span('var', raw);
  if (known.builtin.has(name)) return `<span class="sh-var sh-builtin" title="built-in">${esc(raw)}</span>`;
  if (known.defined.has(name) || ENV_OK.has(name)) return span('var', raw);
  return `<span class="sh-var sh-unknown" title="not defined">${esc(raw)}</span>`;
}

const VAR_RE = /\$\{[^}]*\}|\$[A-Za-z_]\w*|\$[0-9?#@*$!-]/g;

function dquote(str, known) {
  let out = '';
  let last = 0;
  for (const m of str.matchAll(VAR_RE)) {
    out += span('str', str.slice(last, m.index)) + varToken(m[0], known);
    last = m.index + m[0].length;
  }
  return out + span('str', str.slice(last));
}

// Конец «$( … )», начиная сразу после «$(»: учитывает вложенные скобки, кавычки и экранирование.
function subEnd(text, i) {
  let depth = 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') i += 2;
    else if (c === "'") {
      const j = text.indexOf("'", i + 1);
      i = j < 0 ? text.length : j + 1;
    } else if (c === '"') i = dqEnd(text, i);
    else if (c === '(') {
      depth++;
      i++;
    } else if (c === ')') {
      if (--depth === 0) return i;
      i++;
    } else i++;
  }
  return text.length;
}
// Конец строки в двойных кавычках (индекс после закрывающей «"»), i указывает на открывающую.
function dqEnd(text, i) {
  i++;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') i += 2;
    else if (c === '"') return i + 1;
    else if (text.startsWith('$(', i)) i = subEnd(text, i + 2) + 1;
    else i++;
  }
  return text.length;
}
// Строка в двойных кавычках: переменные и $( … ) внутри подсвечиваются отдельно.
function dqHtml(str, known) {
  let out = '';
  let lit = '';
  let i = 0;
  while (i < str.length) {
    if (str[i] === '\\' && i + 1 < str.length) {
      lit += str.slice(i, i + 2);
      i += 2;
    } else if (str.startsWith('$(', i) && i > 0) {
      out += dquote(lit, known);
      lit = '';
      const end = subEnd(str, i + 2);
      out += span('op', '$(') + render(str.slice(i + 2, end), known) + (end < str.length ? span('op', ')') : '');
      i = end + 1;
    } else lit += str[i++];
  }
  return out + dquote(lit, known);
}

// Порядок важен: первая подходящая альтернатива забирает текст
const TOKEN_RE = new RegExp(
  [
    /(?<comment>(?<=^|[\s;])#[^\n]*)/,
    /(?<sq>'[^']*'?)/,
    /(?<sub>\$\(|`)/,
    /(?<var>\$\{[^}]*\}|\$[A-Za-z_]\w*|\$[0-9?#@*$!-])/,
    /(?<hex>\b0x[0-9a-fA-F]+\b)/,
    /(?<op>&&|\|\||[|;&<>()]|\\\n)/,
    /(?<esc>\\.)/,
    /(?<flag>(?<=^|\s)--?[A-Za-z][\w-]*)/,
    /(?<word>[^\s'"`$|;&<>()\\]+)/,
    /(?<ws>\s+)/,
    /(?<other>[^"])/,
  ]
    .map((r) => r.source)
    .join('|'),
  'my',
);

function render(text, known) {
  let out = '';
  let cmdPos = true; // следующее слово — команда
  let afterCmd = null; // предыдущая команда (для подкоманд cast/forge)
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"') {
      const end = dqEnd(text, i);
      out += dqHtml(text.slice(i, end), known);
      i = end;
      cmdPos = false;
      afterCmd = null;
      continue;
    }
    TOKEN_RE.lastIndex = i;
    const m = TOKEN_RE.exec(text);
    if (!m) {
      out += esc(text[i++]);
      continue;
    }
    i = TOKEN_RE.lastIndex;
    const g = m.groups;
    const t = m[0];
    if (g.comment) out += span('comment', t);
    else if (g.sq) {
      out += span('str', t);
      cmdPos = false;
    } else if (g.sub) {
      out += span('op', t);
      cmdPos = true;
    } else if (g.var) {
      out += varToken(t, known);
      cmdPos = false;
    } else if (g.hex) {
      out += span(t.length === 42 ? 'addr' : 'hex', t);
      cmdPos = false;
    } else if (g.op) {
      out += span('op', t);
      if (t !== '>' && t !== '<' && t !== ')' && t !== '\\\n') cmdPos = true;
    } else if (g.esc) {
      out += span('str', t);
      cmdPos = false;
    } else if (g.flag) {
      out += span('flag', t);
    } else if (g.word) {
      const assign = t.match(/^([A-Za-z_]\w*)=(.*)$/s);
      if (cmdPos && assign) {
        out += span('assign', assign[1]) + span('op', '=') + (assign[2] ? span(/^\d+$/.test(assign[2]) ? 'num' : 'plain', assign[2]) : '');
      } else if (KEYWORDS.has(t) && (cmdPos || t === 'in' || t === 'do')) {
        out += span('kw', t);
        cmdPos = t !== 'in' && t !== 'for';
      } else if (cmdPos) {
        out += span('cmd', t);
        afterCmd = t;
        cmdPos = false;
        continue;
      } else if (afterCmd && /^(cast|forge|anvil|chisel)$/.test(afterCmd) && /^[a-z][\w-]*$/.test(t)) {
        out += span('subcmd', t);
      } else if (/^-?\d+(\.\d+)?(e\d+)?$/i.test(t)) {
        out += span('num', t);
      } else {
        out += span('plain', t);
      }
      afterCmd = null;
      continue;
    } else if (g.ws) {
      out += esc(t);
      if (t.includes('\n')) cmdPos = true;
      continue; // пробел не сбрасывает «предыдущую команду»
    } else out += esc(t);
    afterCmd = null;
  }
  return out;
}

/**
 * HTML с подсветкой. known = { builtin: Set, defined: Set } — для пометки неизвестных переменных
 * (без known переменные просто подсвечиваются).
 */
export function highlightBash(text, known) {
  // хвостовой перевод строки textarea иначе «съедается» и слой уезжает
  return `${render(text, known)}\n`;
}
