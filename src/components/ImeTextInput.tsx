import React, { useEffect, useRef, useState } from 'react';

interface ImeTextInputProps {
  value: string;
  onChangeValue: (next: string) => void;
  onSelectSuggestion?: (item: string) => void;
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
 * preventing parent state / Firestore snapshot updates from interrupting IME input
 * or wiping a freshly picked autocomplete suggestion back to "".
 */
export const ImeTextInput: React.FC<ImeTextInputProps> = ({
  value,
  onChangeValue,
  onSelectSuggestion,
  onBlurCommit,
  placeholder,
  required,
  className = '',
  suggestions,
  ariaLabel,
}) => {
  const [localValue, setLocalValue] = useState<string>(value);
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);
  const isComposingRef = useRef<boolean>(false);
  const prevValueRef = useRef<string>(value);
  const suppressSyncRef = useRef<boolean>(false);

  useEffect(() => {
    const prevVal = prevValueRef.current;
    prevValueRef.current = value;

    if (isComposingRef.current) return;

    // External reset only when parent genuinely transitioned from non-empty to empty
    // (e.g. recall / form submit), never while typing/selecting into an already-empty field.
    if (prevVal !== '' && value === '' && !suppressSyncRef.current) {
      setLocalValue('');
      return;
    }

    if (!isFocused && !suppressSyncRef.current) {
      setLocalValue(value);
    }
  }, [value, isFocused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setLocalValue(next);
    setIsDropdownOpen(true);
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
    setIsDropdownOpen(true);
    onChangeValue(next);
  };

  const handleFocus = () => {
    setIsFocused(true);
    setIsDropdownOpen(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    setIsDropdownOpen(false);
    isComposingRef.current = false;
    if (!suppressSyncRef.current && localValue !== value) {
      onChangeValue(localValue);
    }
    onBlurCommit?.(localValue);
  };

  const handleSelectItem = (item: string) => {
    isComposingRef.current = false;
    suppressSyncRef.current = true;
    setLocalValue(item);
    setIsDropdownOpen(false);
    if (onSelectSuggestion) {
      onSelectSuggestion(item);
    } else {
      onChangeValue(item);
    }
    window.setTimeout(() => {
      suppressSyncRef.current = false;
    }, 0);
  };

  const filteredSuggestions =
    suggestions && isFocused && isDropdownOpen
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
        onFocus={handleFocus}
        onMouseDown={() => {
          if (isFocused) setIsDropdownOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setIsDropdownOpen(false);
          }
        }}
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
                  e.stopPropagation();
                  handleSelectItem(item);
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
