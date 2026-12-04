"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type PaletteCommand = { id: string; group: string; label: string; hint?: string; run: () => string | void };

export function CommandPalette({ commands }: { commands: PaletteCommand[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const needle = query.trim().toLowerCase();
  const matches = needle ? commands.filter((command) => `${command.group} ${command.label}`.toLowerCase().includes(needle)) : commands;
  const selected = Math.min(active, Math.max(matches.length - 1, 0));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        returnFocus.current = document.activeElement as HTMLElement | null;
        setQuery(""); setActive(0); setOpen((value) => !value);
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      const typing = target?.closest("input, textarea, select, [contenteditable='true']");
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const field = document.getElementById("incident-question") as HTMLInputElement | null;
        if (field && !field.disabled) { event.preventDefault(); field.focus(); field.select(); }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  function show() {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setQuery(""); setActive(0); setOpen(true);
  }
  function close() {
    setOpen(false);
    returnFocus.current?.focus?.();
  }
  function run(command: PaletteCommand | undefined) {
    if (!command) return;
    setOpen(false);
    const message = command.run();
    if (message) {
      setToast(message);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 1800);
    }
  }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); close(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); setActive((selected + 1) % Math.max(matches.length, 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((selected - 1 + matches.length) % Math.max(matches.length, 1)); }
    else if (event.key === "Enter") { event.preventDefault(); run(matches[selected]); }
  }

  return (
    <>
      <button type="button" className="icon-button" aria-label="Open command palette" aria-haspopup="dialog" onClick={show}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
        </svg>
        <span className="search-label">Search or run a command</span>
        <kbd>⌘K</kbd>
      </button>
      {open && createPortal(
        <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
          <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKeyDown}>
            <div className="palette-input">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
              </svg>
              <input autoFocus value={query} placeholder="Go to a section or run a command…" aria-label="Filter commands"
                role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list"
                aria-activedescendant={matches[selected] ? `palette-${matches[selected].id}` : undefined}
                onChange={(event) => { setQuery(event.target.value); setActive(0); }} />
              <kbd>esc</kbd>
            </div>
            <ul id="palette-list" role="listbox" aria-label="Commands">
              {matches.length === 0 && <li className="palette-empty">No matching command</li>}
              {matches.map((command, index) => {
                const heading = index === 0 || matches[index - 1].group !== command.group ? command.group : null;
                return (
                  <Fragment key={command.id}>
                    {heading && <li className="palette-group" role="presentation">{heading}</li>}
                    <li id={`palette-${command.id}`} role="option" aria-selected={index === selected}
                      onMouseMove={() => { if (index !== selected) setActive(index); }}
                      onClick={() => run(command)}>
                      <span>{command.label}</span>
                      {command.hint && <kbd>{command.hint}</kbd>}
                    </li>
                  </Fragment>
                );
              })}
            </ul>
            <div className="palette-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> run</span><span><kbd>/</kbd> ask OpsPilot</span></div>
          </div>
        </div>,
        document.body,
      )}
      {toast && createPortal(<div className="palette-toast" role="status">{toast}</div>, document.body)}
    </>
  );
}
