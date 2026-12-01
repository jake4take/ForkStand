// Вкладка «Scripts»: разделы → скрипты → константы (таблица) + шаги (bash). Хранятся в daemon (scripts.json).
// Редактирование — по кнопке Edit (черновик), запись в scripts.json — по Save. Run запускает то, что на экране.

import { highlightBash, assignedNames } from './bash-hl.js';

const BUILTIN_VARS = ['RPC', 'ETH_RPC_URL', 'CHAIN_ID', 'NETWORK', 'MY_ADDRESS'];
const BUILTIN_SET = new Set(BUILTIN_VARS);
const ASSIGN_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const uid = () => crypto.randomUUID();

/** Отметка времени для заголовка окна вывода: «26 Nov 14:32:05», в подсказке — полная дата. */
export function timeStamp(at = new Date()) {
  const d = new Date(at);
  const span = document.createElement('span');
  span.className = 't-time';
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  span.textContent = `${date} ${time}`;
  span.title = d.toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'medium' });
  return span;
}

/**
 * Разбор вставленного текста: ведущий блок строк NAME=литерал → константы, остальное → тело скрипта.
 * `# комментарий` справа от значения становится подсказкой. Значения с $ или ` — не константы (вычисляются в скрипте).
 */
export function parseSnippet(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const constants = [];
  const builtins = [];
  let i = 0;
  let pendingComments = [];
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      pendingComments = [];
      continue;
    }
    if (/^\s*#/.test(line)) {
      pendingComments.push(line);
      continue;
    }
    const m = line.match(ASSIGN_RE);
    if (!m) break;
    let [, name, rest] = m;
    let value;
    let hint = '';
    rest = rest.trim();
    const q = rest[0];
    if (q === '"' || q === "'") {
      const end = rest.indexOf(q, 1);
      value = end === -1 ? rest.slice(1) : rest.slice(1, end);
      const after = end === -1 ? '' : rest.slice(end + 1);
      const hm = after.match(/#\s?(.*)$/);
      if (hm) hint = hm[1].trim();
    } else {
      const hm = rest.match(/^(\S*)\s+#\s?(.*)$/) ?? rest.match(/^(\S*)()$/);
      value = hm ? hm[1] : rest;
      hint = hm ? (hm[2] ?? '').trim() : '';
    }
    if (/[$`]/.test(value)) break; // вычисляемая переменная — это уже тело скрипта
    pendingComments = [];
    if (BUILTIN_VARS.includes(name)) builtins.push(name);
    else constants.push({ name, value, hint });
  }
  const body = [...pendingComments, ...lines.slice(i)].join('\n').replace(/^\n+|\s+$/g, '');
  return { constants, builtins, body };
}

export function initScripts(d) {
  const { $, el, api, hlText, esc, confirmModal, netIcon } = d;
  let doc = { sections: [] };
  let loaded = false;
  const openCards = new Set(JSON.parse(localStorage.getItem('openScripts') ?? '[]'));
  const closedSections = new Set(JSON.parse(localStorage.getItem('closedSections') ?? '[]'));
  const collapsedSteps = new Set(JSON.parse(localStorage.getItem('collapsedSteps') ?? '[]'));
  const persistUi = () => {
    localStorage.setItem('openScripts', JSON.stringify([...openCards]));
    localStorage.setItem('closedSections', JSON.stringify([...closedSections]));
    localStorage.setItem('collapsedSteps', JSON.stringify([...collapsedSteps]));
  };

  // ---------- сохранение (только по кнопкам Save / при добавлении и удалении) ----------
  const drafts = new Map(); // id скрипта → черновик (копия) на время редактирования
  const valueDrafts = new Set(); // черновик из правки значений в просмотре (карточка остаётся в просмотре)
  const editingSections = new Set();
  function setSaveState(text, cls = '') {
    const s = $('scripts-save-state');
    s.textContent = text;
    s.className = `muted small save-state ${cls}`;
  }
  async function saveNow() {
    setSaveState('saving…');
    try {
      await api('/scripts', doc);
      setSaveState('saved ✓', 'ok');
      return true;
    } catch (e) {
      setSaveState(`save failed: ${e.message}`, 'err');
      return false;
    }
  }

  async function load() {
    try {
      doc = await api('/scripts');
      loaded = true;
      render();
    } catch (e) {
      $('scripts-root').textContent = `Failed to load scripts: ${e.message}`;
    }
  }

  // ---------- отрисовка ----------
  function render() {
    const root = $('scripts-root');
    root.replaceChildren(...doc.sections.map(renderSection));
    if (!doc.sections.length) root.append(el('p', 'muted small empty-scripts', 'No sections yet — create one to group your scripts.'));
    d.updateButtons();
  }

  const PENCIL = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M11.1 2.2a1.6 1.6 0 0 1 2.3 0l.4.4a1.6 1.6 0 0 1 0 2.3L6 12.7l-3.3.9.9-3.3 7.5-8.1Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="m9.8 3.6 2.6 2.6" stroke="currentColor" stroke-width="1.4"/></svg>';
  /** Кнопка «карандаш» (просмотр) или «Save» (редактирование). */
  function editButton(editing, editTitle) {
    if (editing) return iconButton('Save', 'Save changes (Enter in a name field)', 'edit-btn saving');
    const b = iconButton('', editTitle, 'edit-btn pencil');
    b.innerHTML = PENCIL;
    b.setAttribute('aria-label', editTitle);
    return b;
  }

  function iconButton(text, title, cls = 'icon-btn') {
    const b = el('button', cls, text);
    b.type = 'button';
    b.title = title;
    return b;
  }

  function renderSection(section) {
    const wrap = el('div', 'script-section');
    const head = el('div', 'section-head');
    const chevron = el('span', 'fork-chevron', '▸');
    const editing = editingSections.has(section.id);
    const name = editing
      ? Object.assign(el('input', 'inline-name section-name'), { value: section.name, placeholder: 'Section name', spellcheck: false })
      : el('span', 'section-name section-title', section.name || 'Untitled');
    const count = el('span', 'count-badge', `${section.scripts.length}`);
    count.title = `${section.scripts.length} script(s)`;
    const edit = editButton(editing, 'Rename section');
    const add = iconButton('+ script', 'Add a script to this section', 'link add-script');
    const del = iconButton('✕', 'Delete section', 'snap-del');
    head.append(chevron, name, count, el('span', 'head-spacer'), edit, del);
    const body = el('div', 'section-body');
    body.append(...section.scripts.map((sc) => renderScript(section, sc)), add);

    const isOpen = !closedSections.has(section.id);
    wrap.classList.toggle('open', isOpen);
    body.hidden = !isOpen;
    head.onclick = (e) => {
      if (e.target.closest('input, button')) return;
      const open = body.hidden;
      body.hidden = !open;
      wrap.classList.toggle('open', open);
      open ? closedSections.delete(section.id) : closedSections.add(section.id);
      persistUi();
    };
    const commit = async () => {
      section.name = name.value.trim() || 'Untitled';
      editingSections.delete(section.id);
      await saveNow();
      wrap.replaceWith(renderSection(section));
    };
    edit.onclick = () => {
      if (editing) return commit();
      editingSections.add(section.id);
      const fresh = renderSection(section);
      wrap.replaceWith(fresh);
      fresh.querySelector('input.section-name')?.select();
    };
    if (editing) {
      name.onkeydown = (e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          editingSections.delete(section.id);
          wrap.replaceWith(renderSection(section));
        }
      };
    }
    add.onclick = async () => {
      const sc = { id: uid(), name: 'New script', constants: [], steps: [{ id: uid(), name: '', body: '' }] };
      section.scripts.push(sc);
      openCards.add(sc.id);
      closedSections.delete(section.id);
      drafts.set(sc.id, structuredClone(sc)); // новый скрипт сразу открывается на редактирование
      persistUi();
      await saveNow();
      render();
      document.querySelector(`[data-script="${sc.id}"] .script-name`)?.select();
    };
    del.onclick = async () => {
      const ok = await confirmModal({
        title: 'Delete section',
        text: `Delete “${section.name || 'Untitled'}” and its ${section.scripts.length} script(s)?`,
        ok: 'Delete',
        danger: true,
      });
      if (!ok) return;
      doc.sections = doc.sections.filter((s) => s !== section);
      section.scripts.forEach((sc) => drafts.delete(sc.id));
      saveNow();
      render();
    };
    wrap.append(head, body);
    return wrap;
  }

  /** Перерисовать карточку скрипта, сохранив окно вывода (в т.ч. идущий запуск). */
  function redrawCard(card, section, script) {
    const fresh = renderScript(section, script);
    const oldOut = card.querySelector('.script-output');
    if (oldOut?.childNodes.length) fresh.querySelector('.script-output').replaceWith(oldOut);
    if (card.classList.contains('running')) fresh.classList.add('running');
    card.replaceWith(fresh);
    d.updateButtons();
    return fresh;
  }

  function renderScript(section, script) {
    const draft = drafts.get(script.id);
    const editing = !!draft && !valueDrafts.has(script.id);
    const dirty = !!draft; // есть несохранённые изменения → Save / Cancel
    const s = draft ?? script; // в режиме редактирования всё рисуется и меняется в черновике
    const card = el('div', `script-card${editing ? ' editing' : ''}${dirty && !editing ? ' dirty' : ''}`);
    card.dataset.script = script.id;
    const head = el('div', 'script-head');
    const chevron = el('span', 'fork-chevron', '▸');
    const name = editing
      ? Object.assign(el('input', 'inline-name script-name'), { value: s.name, placeholder: 'Script name', spellcheck: false })
      : el('span', 'script-name script-title', s.name || 'Untitled');
    const edit = editButton(dirty, 'Edit script');
    const pencil = editButton(false, 'Edit script');
    const cancel = iconButton('Cancel', 'Discard changes', 'link cancel-btn');
    const runAll = iconButton('▶', editing ? 'Run all steps of the unsaved version' : 'Run all steps in order (stops on the first error)', 'primary script-run run-all');
    const del = iconButton('✕', 'Delete script', 'snap-del');
    head.append(chevron, name, el('span', 'head-spacer'), ...(dirty ? [cancel] : []), runAll, ...(dirty && !editing ? [pencil] : []), edit, del);

    const body = el('div', 'script-body');
    const steps = renderSteps(s, editing);
    // правка значения в просмотре: создаём черновик «только значения», шапка получает Save / Cancel
    const valueDraft = () => {
      let dr = drafts.get(script.id);
      if (!dr) {
        dr = structuredClone(script);
        drafts.set(script.id, dr);
        valueDrafts.add(script.id);
        // перерисовать карточку и вернуть фокус/курсор в то же поле значения
        const active = document.activeElement;
        const idx = [...card.querySelectorAll('.cv-input')].indexOf(active);
        const pos = active?.selectionStart;
        queueMicrotask(() => {
          const fresh = redrawCard(card, section, script);
          const inp = fresh.querySelectorAll('.cv-input')[idx];
          if (inp) {
            inp.focus();
            if (pos != null) inp.setSelectionRange(pos, pos);
          }
        });
      }
      return dr;
    };
    body.append(renderConstants(s, steps.draw, editing, valueDraft), el('hr', 'divider script-divider'), steps.box);
    const output = el('div', 'script-output');
    body.append(output);

    const isOpen = openCards.has(script.id);
    card.classList.toggle('open', isOpen);
    body.hidden = !isOpen;
    head.onclick = (e) => {
      if (e.target.closest('input, button')) return;
      const open = body.hidden;
      body.hidden = !open;
      card.classList.toggle('open', open);
      open ? openCards.add(script.id) : openCards.delete(script.id);
      persistUi();
    };
    if (editing) {
      name.oninput = () => {
        s.name = name.value;
      };
    }
    pencil.onclick = () => {
      valueDrafts.delete(script.id); // черновик значений → полное редактирование
      redrawCard(card, section, script).querySelector('.script-name')?.focus();
    };
    edit.onclick = async () => {
      if (!dirty) {
        drafts.set(script.id, structuredClone(script));
        openCards.add(script.id);
        persistUi();
        redrawCard(card, section, script).querySelector('.script-name')?.focus();
        return;
      }
      // сохранить: проверка имён констант
      const bad = s.constants.find((c) => c.name && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.name));
      if (bad) {
        setSaveState(`invalid constant name “${bad.name}”`, 'err');
        return;
      }
      const cur = drafts.get(script.id);
      cur.constants = cur.constants.filter((c) => c.name || c.value);
      cur.name = cur.name.trim() || 'Untitled';
      Object.assign(script, structuredClone(cur));
      drafts.delete(script.id);
      valueDrafts.delete(script.id);
      if (await saveNow()) redrawCard(card, section, script);
      else drafts.set(script.id, cur);
    };
    cancel.onclick = async () => {
      const changed = JSON.stringify(drafts.get(script.id)) !== JSON.stringify(script);
      if (changed && !(await confirmModal({ title: 'Discard changes', text: `Discard unsaved changes in “${script.name || 'Untitled'}”?`, ok: 'Discard', danger: true }))) return;
      drafts.delete(script.id);
      valueDrafts.delete(script.id);
      redrawCard(card, section, script);
    };
    // Run запускает то, что на экране: черновик (если есть) или сохранённую версию
    runAll.onclick = () => run(drafts.get(script.id) ?? script, null, output, card);
    del.onclick = async () => {
      const ok = await confirmModal({ title: 'Delete script', text: `Delete “${script.name || 'Untitled'}”?`, ok: 'Delete', danger: true });
      if (!ok) return;
      section.scripts = section.scripts.filter((x) => x !== script);
      drafts.delete(script.id);
      valueDrafts.delete(script.id);
      saveNow();
      render();
    };
    card.append(head, body);
    return card;
  }

  // ---------- константы ----------
  // перекрасить шаги скрипта (изменился список констант → другие «неизвестные» переменные)
  const repaintSteps = (node) => node?.closest('.script-card')?.querySelectorAll('.step-body').forEach((t) => t._paint?.());

  function renderConstants(script, redrawSteps, editing, valueDraft) {
    const box = el('div', 'consts');
    box.append(el('div', 'sub-title', 'Constants'));

    if (!editing) {
      if (!script.constants.length) {
        box.append(el('div', 'muted small', 'No constants'));
        return box;
      }
      const table = el('div', 'const-view');
      script.constants.forEach((c, i) => {
        const v = Object.assign(el('input', 'cv-input mono'), { value: c.value, placeholder: 'value', spellcheck: false });
        v.title = 'Edit the value — Save in the script header keeps it';
        v.oninput = () => {
          // пишем в черновик (создаётся при первой правке), сохраняется кнопкой Save
          valueDraft().constants[i].value = v.value;
        };
        v.onkeydown = (e) => {
          if (e.key === 'Enter') v.closest('.script-card')?.querySelector('.edit-btn.saving')?.click();
        };
        table.append(el('span', 'cv-name mono', c.name), v, el('span', 'cv-hint muted', c.hint ?? ''));
      });
      box.append(table);
      return box;
    }

    const table = el('div', 'const-table');
    const note = el('div', 'muted small paste-note');

    const drawRows = () => {
      table.replaceChildren(
        ...script.constants.map((c) => {
          const row = el('div', 'const-row');
          const n = Object.assign(el('input', 'mono'), { value: c.name, placeholder: 'NAME', spellcheck: false });
          const v = Object.assign(el('input', 'mono'), { value: c.value, placeholder: 'value', spellcheck: false });
          const h = Object.assign(el('input'), { value: c.hint ?? '', placeholder: 'hint (optional)', spellcheck: false });
          const x = iconButton('✕', 'Remove constant', 'snap-del');
          n.oninput = () => {
            c.name = n.value.trim();
            n.classList.toggle('invalid', !!c.name && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.name));
            repaintSteps(row);
          };
          v.oninput = () => {
            c.value = v.value;
          };
          h.oninput = () => {
            c.hint = h.value;
          };
          x.onclick = () => {
            const card = row.closest('.script-card');
            script.constants = script.constants.filter((k) => k !== c);
            drawRows();
            repaintSteps(card);
          };
          row.append(n, v, h, x);
          return row;
        }),
      );
    };
    drawRows();

    const add = iconButton('+ constant', 'Add a constant', 'link');
    add.onclick = () => {
      script.constants.push({ name: '', value: '', hint: '' });
      drawRows();
      table.lastElementChild?.querySelector('input')?.focus();
    };

    // вставка: NAME=value строки (или весь сниппет) → таблица + тело
    const paste = Object.assign(el('textarea', 'mono paste-area'), {
      placeholder: 'Paste NAME=value lines or a whole snippet',
      rows: 2,
      spellcheck: false,
    });
    paste.addEventListener('input', () => {
      const text = paste.value;
      if (!text.trim()) return;
      const { constants, builtins, body } = parseSnippet(text);
      let added = 0;
      let updated = 0;
      for (const c of constants) {
        const existing = script.constants.find((k) => k.name === c.name);
        if (existing) {
          existing.value = c.value;
          if (c.hint) existing.hint = c.hint;
          updated++;
        } else {
          script.constants.push(c);
          added++;
        }
      }
      const parts = [];
      if (added) parts.push(`${added} added`);
      if (updated) parts.push(`${updated} updated`);
      if (builtins.length) parts.push(`${builtins.join(', ')} provided automatically`);
      if (body) {
        const empty = script.steps.find((s) => !s.body.trim());
        if (empty) empty.body = body;
        else script.steps.push({ id: uid(), name: '', body });
        parts.push('script body → step');
      }
      note.textContent = parts.join(' · ') || 'nothing recognised';
      paste.value = '';
      drawRows();
      redrawSteps(); // и подсветка «неизвестных» переменных с новыми константами
    });

    box.append(table, add, paste, note);
    return box;
  }

  // ---------- шаги ----------
  function renderSteps(script, editing) {
    const box = el('div', 'steps');
    box.append(el('div', 'sub-title', 'Steps'));
    const list = el('div', 'step-list');
    const known = () => {
      // константы + всё, что присваивают шаги скрипта (переменные из ранних шагов видны в «Run all»)
      const defined = new Set((script.constants ?? []).map((c) => String(c.name ?? '').trim()).filter(Boolean));
      for (const st of script.steps) assignedNames(st.body ?? '').forEach((n) => defined.add(n));
      return { builtin: BUILTIN_SET, defined };
    };
    const draw = () => {
      list.replaceChildren(
        ...script.steps.map((step, i) => {
          const wrap = el('div', `step${collapsedSteps.has(step.id) ? ' collapsed' : ''}`);
          const head = el('div', 'row step-head');
          const chevron = el('span', 'fork-chevron step-chevron', '▸');
          const num = el('span', 'step-num', `${i + 1}`);
          // сворачивание шага: клик по шапке (кроме кнопок и поля имени), состояние — локально в браузере
          head.title = 'Collapse / expand';
          head.onclick = (e) => {
            if (e.target.closest('button, input')) return;
            const collapsed = wrap.classList.toggle('collapsed');
            if (collapsed) collapsedSteps.add(step.id);
            else collapsedSteps.delete(step.id);
            persistUi();
            if (!collapsed) wrap._onExpand?.();
          };
          const runBtn = iconButton('▶', editing ? 'Run this step (unsaved version)' : 'Run this step only', 'primary script-run step-run');
          runBtn.onclick = () => {
            const card = list.closest('.script-card');
            run(drafts.get(card.dataset.script) ?? script, [step.id], card.querySelector('.script-output'), card);
          };

          if (!editing) {
            const title = el('span', `grow step-title${step.name ? '' : ' muted'}`, step.name || `Step ${i + 1}`);
            const lines = step.body.trim() ? step.body.trim().split('\n').length : 0;
            head.append(chevron, num, title, el('span', 'step-lines muted', lines === 1 ? '1 line' : `${lines} lines`), runBtn);
            const view = el('pre', 'mono code-view');
            if (step.body.trim()) view.innerHTML = highlightBash(step.body.replace(/\n+$/, ''), known()).replace(/\n$/, '');
            else view.append(el('span', 'muted', 'empty step'));
            wrap.append(head, view);
            return wrap;
          }

          const name = Object.assign(el('input', 'grow'), { value: step.name, placeholder: `Step ${i + 1} name`, spellcheck: false });
          const del = iconButton('✕', 'Delete step', 'snap-del');
          head.append(chevron, num, name, runBtn, del);
          const code = Object.assign(el('textarea', 'mono step-body'), {
            value: step.body,
            placeholder: 'cast call $QUEUE "syncRedeemParams()(uint256,uint32,uint256,uint256,uint256)"',
            spellcheck: false,
          });
          // Подсветка: <pre> под прозрачным textarea (ввод, undo, вставка — нативные)
          const hl = el('pre', 'mono step-hl');
          hl.setAttribute('aria-hidden', 'true');
          const editor = el('div', 'code-editor');
          editor.append(hl, code);
          const paint = () => {
            hl.innerHTML = highlightBash(code.value, known());
            hl.scrollTop = code.scrollTop;
          };
          code._paint = paint;
          const grow = () => {
            code.style.height = 'auto';
            code.style.height = `${Math.min(Math.max(code.scrollHeight, 56), 420)}px`;
          };
          requestAnimationFrame(() => {
            grow();
            paint();
          });
          // у свёрнутого шага textarea скрыт и высоту не посчитать — пересчитываем при разворачивании
          wrap._onExpand = () => {
            grow();
            paint();
          };
          code.addEventListener('scroll', () => {
            hl.scrollTop = code.scrollTop;
            hl.scrollLeft = code.scrollLeft;
          });
          code.addEventListener('input', () => {
            step.body = code.value;
            grow();
            // переменные, определённые здесь, влияют на подсветку соседних шагов
            list.querySelectorAll('.step-body').forEach((t) => t._paint?.());
          });
          // Tab в коде — отступ, а не уход фокуса
          code.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab') return;
            e.preventDefault();
            code.setRangeText('  ', code.selectionStart, code.selectionEnd, 'end');
            code.dispatchEvent(new Event('input'));
          });
          name.oninput = () => {
            step.name = name.value;
          };
          del.onclick = async () => {
            if (step.body.trim()) {
              const ok = await confirmModal({ title: 'Delete step', text: `Delete step ${i + 1}${step.name ? ` “${step.name}”` : ''}?`, ok: 'Delete', danger: true });
              if (!ok) return;
            }
            script.steps = script.steps.filter((s) => s !== step);
            draw();
          };
          wrap.append(head, editor);
          return wrap;
        }),
      );
      if (!script.steps.length) list.append(el('div', 'muted small', 'No steps'));
      d.updateButtons();
    };
    draw();
    box.append(list);
    if (editing) {
      const add = iconButton('+ step', 'Add a step (shares the constants)', 'link');
      add.onclick = () => {
        script.steps.push({ id: uid(), name: '', body: '' });
        draw();
        list.lastElementChild?.querySelector('textarea')?.focus();
      };
      box.append(add);
    }
    return { box, draw };
  }

  // ---------- запуск и вывод ----------
  function renderLine(l) {
    const div = el('div', `t-line${l.stream === 'stderr' ? ' t-err' : ''}`);
    if (l.text.startsWith('::step::')) {
      div.className = 't-line t-step';
      div.textContent = `▶ ${l.text.slice(8)}`;
    } else if (l.text.startsWith('::fail::')) {
      div.className = 't-line t-err';
      div.textContent = `✕ step failed (exit ${l.text.slice(8)}) — stopped`;
    } else if (l.text.startsWith('::stopped::')) {
      div.className = 't-line t-err';
      div.textContent = '■ stopped';
    } else {
      div.innerHTML = l.stream === 'stderr' ? esc(l.text) || '&nbsp;' : hlText(l.text) || '&nbsp;';
    }
    return div;
  }

  async function run(script, stepIds, output, card) {
    const net = d.getNetwork();
    const stepName = stepIds ? script.steps.find((s) => s.id === stepIds[0])?.name || `step ${script.steps.findIndex((s) => s.id === stepIds[0]) + 1}` : 'all steps';
    const term = el('div', 'output term');
    const head = el('div', 't-head');
    const title = el('span', 't-title', `${script.name || 'Script'} · ${stepName}`);
    const stop = iconButton('■ Stop', 'Stop the script', 'link t-stop');
    const close = iconButton('✕', 'Close', 't-close');
    let stamp = timeStamp(); // время запуска, по завершении — время окончания
    head.append(el('span', 't-prompt', '›'), netIcon(net, 13), title, stamp, stop, close);
    const bodyEl = el('div', 't-body script-log');
    term.append(head, bodyEl);
    output.replaceChildren(term);
    head.onclick = (e) => {
      if (e.target.closest('button')) return;
      term.classList.toggle('collapsed');
    };
    close.onclick = () => term.remove();

    let id;
    try {
      ({ id } = await api('/scripts/run', {
        network: net,
        script,
        stepIds,
        myAddress: d.getMyAddress(),
        autoSnapshot: $('scripts-auto-snapshot').checked,
      }));
    } catch (e) {
      stop.remove();
      bodyEl.append(renderLine({ text: e.message, stream: 'stderr' }));
      return;
    }
    card.classList.add('running');
    d.setBusy(card, true);
    stop.onclick = () => api('/scripts/stop', { id }).catch(() => {});
    let from = 0;
    for (;;) {
      let r;
      try {
        r = await api(`/scripts/run?id=${id}&from=${from}`);
      } catch (e) {
        bodyEl.append(renderLine({ text: `lost connection to daemon: ${e.message}`, stream: 'stderr' }));
        break;
      }
      const atBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 24;
      r.lines.forEach((l) => bodyEl.append(renderLine(l)));
      if (atBottom) bodyEl.scrollTop = bodyEl.scrollHeight;
      from = r.next;
      if (r.done) {
        const fin = timeStamp();
        stamp.replaceWith(fin);
        stamp = fin;
        const ok = r.exitCode === 0;
        const foot = el('div', `t-line ${ok ? 't-done' : 't-err'}`, `${ok ? '✓ done' : `✕ exit ${r.exitCode}`} · ${(r.durationMs / 1000).toFixed(1)}s`);
        bodyEl.append(foot);
        bodyEl.scrollTop = bodyEl.scrollHeight;
        term.classList.toggle('err', !ok);
        break;
      }
      await new Promise((res) => setTimeout(res, 300));
    }
    stop.remove();
    card.classList.remove('running');
    d.setBusy(card, false);
  }

  // ---------- верхний уровень ----------
  $('section-add').onclick = async () => {
    const section = { id: uid(), name: 'New section', scripts: [] };
    doc.sections.push(section);
    editingSections.add(section.id); // имя сразу на редактирование
    await saveNow();
    render();
    document.querySelectorAll('.section-name')[doc.sections.length - 1]?.select();
  };

  return {
    load: () => (loaded ? d.updateButtons() : load()),
    reload: load,
  };
}
