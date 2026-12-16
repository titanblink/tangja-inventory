import React, { useEffect, useRef, useState } from 'react';

interface ImeTextInputProps {
  value: string;
  onChangeValue: (next: string) => void;
  onBlurCommit?: (currentVal: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
  suggestions?: string[];
  ariaLabel?: string;
}

/**
 * Korean/CJK IME-safe controlled input.
 * Keeps local composition state intact while Hangul syllables are being composed,
 * preventing parent state / Firestore snapshot updates from interrupting IME input.
 */
export const ImeTextInput: React.FC<ImeTextInputProps> = ({
  value,
  onChangeValue,
  onBlurCommit,
  placeholder,
  required,
  className = '',
  suggestions,
  ariaLabel,
}) => {
  const [localValue, setLocalValue] = useState<string>(value);
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const isComposingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isComposingRef.current && !isFocused) {
      setLocalValue(value);
    }
  }, [value, isFocused]);

  // Also sync when value changes externally (e.g. form reset after submit -> '')
  useEffect(() => {
    if (!isComposingRef.current && value === '' && localValue !== '') {
      setLocalValue('');
    }
  }, [value, localValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setLocalValue(next);
    if (!isComposingRef.current) {
      onChangeValue(next);
    }
  };

  const handleCompositionStart = () => {
    isComposingRef.current = true;
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = false;
    const next = e.currentTarget.value;
    setLocalValue(next);
    onChangeValue(next);
  };

  const handleBlur = () => {
    setIsFocused(false);
    isComposingRef.current = false;
    if (localValue !== value) {
      onChangeValue(localValue);
    }
    onBlurCommit?.(localValue);
  };

  const filteredSuggestions =
    suggestions && isFocused
      ? suggestions
          .filter((s) => {
            const q = localValue.trim().toLowerCase();
            if (!q) return true;
            return s.toLowerCase().includes(q) && s.toLowerCase() !== q;
          })
          .slice(0, 8)
      : [];

  return (
    <div className="relative w-full">
      <input
        type="text"
        value={localValue}
        onChange={handleChange}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onFocus={() => setIsFocused(true)}
        onBlur={handleBlur}
        placeholder={placeholder}
        required={required}
        aria-label={ariaLabel}
        lang="ko"
        autoComplete="off"
        className={className}
      />

      {filteredSuggestions.length > 0 && (
        <ul className="absolute left-0 right-0 top-full mt-1 z-30 max-h-44 overflow-y-auto clean-scroll bg-white border border-slate-200 rounded-lg shadow-lg divide-y divide-slate-100">
          {filteredSuggestions.map((item) => (
            <li key={item}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setLocalValue(item);
                  onChangeValue(item);
                  setIsFocused(false);
                }}
                className="w-full px-3 py-1.5 text-left text-xs text-slate-800 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer"
              >
                {item}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
