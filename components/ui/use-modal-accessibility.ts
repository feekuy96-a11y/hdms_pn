"use client";

import { useCallback, useEffect, useRef } from "react";

const focusableSelector = [
  'a[href]', 'button:not([disabled]):not([tabindex="-1"])', 'input:not([disabled])',
  'select:not([disabled]):not([aria-hidden=true])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(",");

function hasOpenNativePicker(dialog: HTMLElement | null): boolean {
  return !!dialog && CSS.supports("selector(select:open)") &&
    !!dialog.querySelector("select[data-hdms-native-picker]:open");
}

/** Focus, Escape and Tab containment shared by every Admin dialog. */
export function useModalAccessibility(isOpen: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || hasOpenNativePicker(dialogRef.current)) return;
      if (event.target instanceof HTMLElement && event.target.matches('[data-hdms-combobox][aria-expanded="true"]') && dialogRef.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", closeOnEscape, true);
    const frame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog || (document.activeElement && dialog.contains(document.activeElement))) return;
      const first = dialog.querySelector<HTMLElement>(focusableSelector);
      (first || dialog).focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", closeOnEscape, true);
      returnFocusRef.current?.focus?.();
    };
  }, [isOpen]);

  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (event.nativeEvent.isComposing || hasOpenNativePicker(dialogRef.current)) return;
      event.preventDefault();
      onCloseRef.current();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = dialogRef.current;
    const focusable = dialog ? Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)) : [];
    if (focusable.length === 0) {
      event.preventDefault();
      dialog?.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  return { dialogRef, onKeyDown };
}
