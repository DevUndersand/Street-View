import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import styles from './NumberField.module.css';

interface NumberFieldProps {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (value: number) => void;
}

/**
 * Integer/range field with forgiving typing: in-range values commit as you type,
 * and on blur (or Enter) the text snaps to the nearest step and clamps to
 * min–max; empty or non-numeric text reverts to the last committed value.
 */
export function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: NumberFieldProps) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  const snap = (n: number) => Math.min(max, Math.max(min, Math.round(n / step) * step));

  const commit = (): boolean => {
    const raw = text.trim();
    if (raw === '') return false;
    const n = Number(raw);
    if (!Number.isFinite(n)) return false;
    const snapped = snap(n);
    if (snapped !== value) onChange(snapped);
    setText(String(snapped));
    return true;
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    setText(raw);
    if (raw.trim() === '') return;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= min && n <= max) {
      const snapped = snap(n);
      if (snapped !== value) onChange(snapped);
    }
  };

  const handleBlur = () => {
    setFocused(false);
    if (!commit()) setText(String(value));
  };

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.inputWrap}>
        <input
          ref={inputRef}
          id={id}
          className={styles.input}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={text}
          aria-describedby={`${id}-hint`}
          onChange={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              inputRef.current?.blur();
            }
          }}
        />
        {suffix && <span className={styles.suffix}>{suffix}</span>}
      </div>
      <p id={`${id}-hint`} className={styles.hint}>
        {hint}
      </p>
    </div>
  );
}
