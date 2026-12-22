import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { normalizeHex, normalizeHex6 } from '@/ui/theme';
import styles from './ColorField.module.css';

interface ColorFieldProps {
  id: string;
  label: string;
  hint?: string;
  /** The currently previewed color (normalised `#rrggbb`). */
  value: string;
  /** Called with a valid normalised hex color to preview immediately. */
  onPreview: (hex: string) => void;
}

/**
 * One color role: a native color picker swatch plus a hex text field.
 * Valid complete values preview live; on blur/Enter the text is normalised
 * (3-digit input expands to 6). Invalid text reverts to the last valid value
 * and shows an inline error.
 */
export function ColorField({ id, label, hint, value, onPreview }: ColorFieldProps) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow external value changes (picker, profile switch, discard) unless the
  // player is mid-edit in the hex field.
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setText(value);
  }, [value]);

  const handleText = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    setText(raw);
    setError(null);
    const six = normalizeHex6(raw);
    if (six) onPreview(six);
  };

  const commitText = () => {
    const normal = normalizeHex(text);
    if (normal) {
      setText(normal);
      setError(null);
      if (normal !== value) onPreview(normal);
      return;
    }
    setText(value);
    setError('Use a hex color like #e0a066.');
  };

  const handlePicker = (event: ChangeEvent<HTMLInputElement>) => {
    const hex = normalizeHex6(event.target.value);
    if (!hex) return;
    setError(null);
    setText(hex);
    onPreview(hex);
  };

  return (
    <div className={styles.field}>
      <label htmlFor={`${id}-hex`} className={styles.label}>
        {label}
      </label>
      {hint ? <span className={styles.hint}>{hint}</span> : null}
      <div className={`${styles.controls} ${hint ? '' : styles.controlsNoHint}`}>
        <span className={styles.swatch} style={{ background: value }}>
          <input
            type="color"
            className={styles.picker}
            aria-label={`${label} color picker`}
            value={value}
            onChange={handlePicker}
          />
        </span>
        <input
          ref={inputRef}
          id={`${id}-hex`}
          className={`${styles.hex} ${error ? styles.hexInvalid : ''}`}
          type="text"
          value={text}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-hex-error` : undefined}
          onChange={handleText}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitText();
            }
          }}
        />
      </div>
      {error && (
        <p id={`${id}-hex-error`} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
