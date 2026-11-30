"use client";

import {
  Children, Fragment, cloneElement, isValidElement, useId, useRef, useState,
  type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { Search, X } from "lucide-react";
import styles from "./SearchableSelect.module.css";

type OptionProps = { children?: ReactNode; value?: string | number; label?: string; hidden?: boolean; disabled?: boolean };
type SelectProps = ComponentPropsWithoutRef<"select"> & { searchLabel?: string };

function textOf(node: ReactNode): string {
  return Children.toArray(node).map((child) =>
    typeof child === "string" || typeof child === "number" ? String(child)
      : isValidElement<OptionProps>(child) ? textOf(child.props.children) : "").join("");
}

function searchText(value: string | number): string {
  return String(value).normalize("NFC").toLocaleLowerCase("th")
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50))
    .replace(/(?:ทล\s*\.?|ก\.?\s*ม\.?)\s*(?=\d)/gu, " ")
    .replace(/\s*\+\s*/g, "+")
    .trim();
}

function filterOptions(children: ReactNode, terms: string[], currentValue: string): { nodes: ReactNode; matches: number } {
  let matches = 0;
  const nodes = Children.map(children, (child) => {
    if (!isValidElement<OptionProps>(child)) return child;
    if (child.type === Fragment || child.type === "optgroup") {
      const nested = filterOptions(child.props.children, terms, currentValue);
      matches += nested.matches;
      return cloneElement(child, { ...child.props, children: nested.nodes });
    }
    if (child.type !== "option" || child.props.hidden) return child;
    const label = child.props.label ?? textOf(child.props.children);
    const value = String(child.props.value ?? textOf(child.props.children));
    if (value === "") return child;
    const haystack = searchText(`${label} ${value}`);
    if (terms.every((term) => haystack.includes(term))) {
      if (!child.props.disabled) matches++;
      return child;
    }
    return value === currentValue ? cloneElement(child, { hidden: true }) : null;
  });
  return { nodes, matches };
}

/** Keeps native select semantics, including mobile pickers, selected values and form events. */
export function SearchableSelect({ searchLabel, children, className, id, onChange, ...props }: SelectProps) {
  const uid = useId();
  const inputId = `${uid}-search`;
  const selectId = id ?? `${uid}-select`;
  const selectRef = useRef<HTMLSelectElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState<{ query: string; initialValue: string } | null>(null);
  const open = search !== null && !props.disabled;
  const name = searchLabel ?? props["aria-label"];
  const searchName = name ? `ค้นหาตัวเลือก: ${name}` : "ค้นหาตัวเลือก";
  const terms = open ? searchText(search.query).split(/\s+/).filter(Boolean) : [];
  const filtered = terms.length
    ? filterOptions(children, terms, String(props.value ?? search?.initialValue ?? ""))
    : null;

  return (
    <span className={styles.root}>
      <span className={styles.row}>
        <select
          {...props}
          id={selectId}
          ref={selectRef}
          data-hdms-native-picker
          className={`${styles.select}${className ? ` ${className}` : ""}`}
          onChange={(event) => {
            onChange?.(event);
            setSearch(null);
          }}
        >
          {filtered ? filtered.nodes : children}
        </select>
        <button
          ref={toggleRef}
          type="button"
          className={styles.toggle}
          disabled={props.disabled}
          aria-label={open ? `ปิดการ${searchName}` : searchName}
          aria-expanded={open}
          aria-controls={open ? inputId : undefined}
          title={open ? "ปิดการค้นหา" : "ค้นหาตัวเลือก"}
          onClick={() => setSearch(open ? null : { query: "", initialValue: selectRef.current?.value ?? "" })}
        >
          {open ? <X size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
        </button>
      </span>
      {open && (
        <span className={styles.searchPanel}>
          <input
            id={inputId}
            className={styles.search}
            type="search"
            aria-label={searchName}
            aria-controls={selectId}
            placeholder="พิมพ์เพื่อกรองตัวเลือก…"
            value={search.query}
            autoFocus
            onChange={(event) => setSearch({ ...search, query: event.target.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setSearch(null);
                toggleRef.current?.focus();
              } else if (event.key === "Enter" || event.key === "ArrowDown") {
                event.preventDefault();
                selectRef.current?.focus();
              }
            }}
            data-hdms-picker-search
          />
          {filtered && <span className={styles.status} role="status">
            {filtered.matches ? `พบ ${filtered.matches} ตัวเลือก` : "ไม่พบตัวเลือกที่ตรงกับคำค้นหา"}
          </span>}
        </span>
      )}
    </span>
  );
}
