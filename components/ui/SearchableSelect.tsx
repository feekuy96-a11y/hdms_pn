"use client";

import {
  Children, Fragment, isValidElement, useEffect, useId, useMemo, useRef, useState,
  type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import styles from "./SearchableSelect.module.css";

type OptionProps = { children?: ReactNode; value?: string | number; label?: string; hidden?: boolean; disabled?: boolean };
type SelectProps = ComponentPropsWithoutRef<"select"> & { searchLabel?: string; rootClassName?: string };
type Choice = { value: string; label: string; group: string; hidden: boolean; disabled: boolean; haystack: string };

function textOf(node: ReactNode): string {
  return Children.toArray(node).map((child) =>
    typeof child === "string" || typeof child === "number" ? String(child)
      : isValidElement<OptionProps>(child) ? textOf(child.props.children) : "").join("");
}

function searchText(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("th")
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50))
    .replace(/(?:ทล\s*\.?|ก\.?\s*ม\.?)\s*(?=\d)/gu, " ")
    .replace(/\s*\+\s*/g, "+")
    .trim();
}

function collectOptions(children: ReactNode, group = "", disabled = false, hidden = false): Choice[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<OptionProps>(child)) return [];
    if (child.type === Fragment || child.type === "optgroup") {
      return collectOptions(child.props.children, child.props.label ?? group, disabled || !!child.props.disabled, hidden || !!child.props.hidden);
    }
    if (child.type !== "option") return [];
    const label = child.props.label ?? textOf(child.props.children);
    const value = String(child.props.value ?? textOf(child.props.children));
    return [{
      label, value, group, disabled: disabled || !!child.props.disabled, hidden: hidden || !!child.props.hidden,
      haystack: searchText(`${label} ${value}`),
    }];
  });
}

/** An editable combobox with a native select backing form values and existing onChange contracts. */
export function SearchableSelect({
  searchLabel, rootClassName, children, className, id, onChange, onInvalid, tabIndex, ...props
}: SelectProps) {
  const uid = useId();
  const inputId = id ?? `${uid}-select`;
  const listId = `${uid}-options`;
  const root = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pointingAtList = useRef(false);
  const [draft, setDraft] = useState<{ text: string; index: number } | null>(null);
  const options = useMemo(() => collectOptions(children), [children]);
  const [internalValue, setInternalValue] = useState(() => String(props.defaultValue ?? options.find((o) => !o.disabled)?.value ?? ""));
  const value = props.value === undefined ? internalValue : String(props.value);
  const label = options.find((o) => o.value === value)?.label ?? "";
  const open = draft !== null && !props.disabled;
  const query = open ? draft.text : "";
  const matches = useMemo(() => {
    const terms = searchText(query).split(/\s+/).filter(Boolean);
    return options.filter((o) => !o.hidden && (terms.length === 0 || (o.value !== "" && terms.every((term) => o.haystack.includes(term)))));
  }, [options, query]);
  const measurementLabels = useMemo(() => [...new Set(options.filter((option) => !option.hidden).flatMap(({label, group}) => [label, group]))].join("\n"), [options]);
  const firstEnabled = matches.findIndex((o) => !o.disabled);
  const active = open && draft.index >= 0 && matches[draft.index] && !matches[draft.index].disabled ? draft.index : -1;
  const activeId = active < 0 ? undefined : `${listId}-${active}`;
  const name = props["aria-label"];
  const listName = searchLabel ?? name;

  function choose(option: Choice) {
    const field = select.current;
    if (!field || option.disabled || props.disabled) return;
    if (field.value !== option.value) {
      field.value = option.value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
    setDraft(null);
    requestAnimationFrame(() => { if (document.activeElement === input.current) input.current?.select(); });
  }

  useEffect(() => {
    const form = select.current?.form;
    if (props.value !== undefined || !form) return;
    const reset = () => {
      setDraft(null);
      setInternalValue(String(props.defaultValue ?? options.find((o) => !o.disabled)?.value ?? ""));
    };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [options, props.defaultValue, props.value]);

  useEffect(() => {
    if (!open) return;
    const panel = list.current, anchor = root.current;
    if (!panel || !anchor) return;
    const viewport = window.visualViewport;
    const frame = anchor.closest("[data-picker-frame], [role=dialog]");
    const measure = document.createElement("canvas").getContext("2d");
    let preferredWidth = 0;
    function measureLabels() {
      if (!panel?.isConnected || !measure) return;
      const sample = panel.querySelector<HTMLElement>("[role=option]");
      if (!sample) return;
      const style = window.getComputedStyle(sample);
      measure.font = `600 ${style.fontSize} ${style.fontFamily}`;
      const padding = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd);
      const longest = measurementLabels.split("\n").reduce((width, label) => Math.max(width, measure.measureText(label).width), 0);
      preferredWidth = Math.ceil(longest + padding + 24);
    }
    function place() {
      if (!panel || !anchor) return;
      const r = anchor.getBoundingClientRect();
      const edge = 8, gap = 4;
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      const top = viewport?.offsetTop ?? 0;
      const above = r.top - top - gap - edge, below = bottom - r.bottom - gap - edge;
      const room = Math.max(0, above > below && below < 160 ? above : below);
      const up = above > below && below < 160;
      const viewportLeft = (viewport?.offsetLeft ?? 0) + edge;
      const viewportRight = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) - edge;
      const frameRect = frame?.getBoundingClientRect();
      const frameLeft = Math.max(viewportLeft, (frameRect?.left ?? viewportLeft - edge) + edge);
      const frameRight = Math.min(viewportRight, (frameRect?.right ?? viewportRight + edge) - edge);
      const width = Math.max(0, Math.min(Math.max(r.width, preferredWidth), frameRight - frameLeft));
      const left = Math.max(frameLeft, Math.min(r.left, frameRight - width));
      panel.style.setProperty("--picker-left", `${left}px`);
      panel.style.setProperty("--picker-width", `${width}px`);
      panel.style.setProperty("--picker-top", up ? "auto" : `${r.bottom + gap}px`);
      panel.style.setProperty("--picker-bottom", up ? `${window.innerHeight - r.top + gap}px` : "auto");
      panel.style.setProperty("--picker-height", `${Math.min(288, room)}px`);
    }
    place();
    if (typeof panel.showPopover === "function") panel.showPopover();
    measureLabels();
    place();
    let disposed = false;
    void document.fonts?.ready.then(() => { if (!disposed) { measureLabels(); place(); } });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(anchor);
    if (frame) observer?.observe(frame);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.contains(event.target)) setDraft(null);
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      disposed = true;
      if (typeof panel.hidePopover === "function" && panel.matches(":popover-open")) panel.hidePopover();
      pointingAtList.current = false;
      observer?.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [open, measurementLabels]);

  useEffect(() => {
    const panel = list.current, item = activeId && document.getElementById(activeId);
    if (!panel || !item) return;
    const p = panel.getBoundingClientRect(), r = item.getBoundingClientRect();
    if (r.top < p.top) panel.scrollTop -= p.top - r.top;
    else if (r.bottom > p.bottom) panel.scrollTop += r.bottom - p.bottom;
  }, [activeId, query]);

  return (
    <span ref={root} className={`${styles.root}${rootClassName ? ` ${rootClassName}` : ""}`} data-hdms-select>
      <span className={styles.control}>
        <input
          ref={input} id={inputId} type="text" role="combobox"
          className={`${styles.input}${className ? ` ${className}` : ""}`}
          value={open ? query : label}
          placeholder={open ? label || "พิมพ์เพื่อค้นหา" : undefined}
          disabled={props.disabled} tabIndex={tabIndex} autoComplete="off" spellCheck={false}
          aria-label={name} aria-labelledby={props["aria-labelledby"]} aria-describedby={props["aria-describedby"]}
          aria-invalid={props["aria-invalid"]} aria-required={props.required || undefined}
          aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={activeId}
          data-hdms-combobox
          onFocus={(event) => { if (!open) event.currentTarget.select(); }}
          onClick={() => { if (!open) setDraft({ text: "", index: -1 }); }}
          onChange={(event) => setDraft({ text: event.currentTarget.value, index: -1 })}
          onBlur={(event) => {
            if (pointingAtList.current || (event.relatedTarget instanceof Node && root.current?.contains(event.relatedTarget))) return;
            setDraft(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              let index = active < 0 ? (step === 1 ? -1 : matches.length) : active;
              for (let i = index + step; i >= 0 && i < matches.length; i += step) {
                if (!matches[i].disabled) { index = i; break; }
              }
              setDraft({ text: query, index });
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
              requestAnimationFrame(() => input.current?.select());
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              const option = matches[active >= 0 ? active : firstEnabled];
              if (option) choose(option);
            } else if (event.key === "Tab") {
              setDraft(null);
            }
          }}
        />
        <span aria-hidden="true" className={styles.chevron}>
          <ChevronDown size={16} />
        </span>
      </span>
      {open && <div id={listId} ref={list} className={styles.list} role="listbox"
        aria-label={listName ? `ตัวเลือก: ${listName}` : "ตัวเลือก"} popover="manual"
        onPointerDown={() => { pointingAtList.current = true; }}
        onPointerUp={() => { window.setTimeout(() => { pointingAtList.current = false; }, 0); }}
        onPointerCancel={() => { pointingAtList.current = false; }}>
        {matches.map((option, index) => <Fragment key={`${option.value}-${index}`}>
          {option.group && option.group !== matches[index - 1]?.group && <div className={styles.group} role="presentation">{option.group}</div>}
          <div role="option" id={`${listId}-${index}`} aria-selected={option.value === value}
            aria-disabled={option.disabled || undefined} data-active={active === index || undefined}
            className={styles.option}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => { event.preventDefault(); choose(option); }}>{option.label}</div>
        </Fragment>)}
        {matches.length === 0 && <p className={styles.empty} role="status">ไม่พบตัวเลือกที่ตรงกับคำค้นหา</p>}
      </div>}
      <select
        {...props}
        ref={select}
        tabIndex={-1}
        aria-hidden="true"
        aria-label={undefined}
        aria-labelledby={undefined}
        className={styles.backing}
        data-hdms-select-value
        onInvalid={(event) => {
          event.preventDefault();
          input.current?.focus();
          setDraft({ text: "", index: -1 });
          onInvalid?.(event);
        }}
        onChange={(event) => {
          setInternalValue(event.currentTarget.value);
          setDraft(null);
          onChange?.(event);
        }}
      >
        {children}
      </select>
    </span>
  );
}
