export interface SwitchProps {
  id?: string;
  checked: boolean;
  onChange: (nextChecked: boolean) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function Switch({
  id,
  checked,
  onChange,
  disabled = false,
  size = 'sm',
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: SwitchProps) {
  const isMedium = size === 'md';
  const trackClasses = isMedium ? 'h-5 w-9' : 'h-[18px] w-8';
  const thumbClasses = isMedium ? 'h-3.5 w-3.5' : 'h-3 w-3';
  const translateStyle = checked
    ? isMedium
      ? 'translateX(18px)'
      : 'translateX(16px)'
    : 'translateX(2px)';

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-transparent p-0 ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      }`}
      style={{
        minBlockSize: '24px',
        minInlineSize: isMedium ? '36px' : '32px',
      }}
    >
      <span
        aria-hidden="true"
        className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-150 ${trackClasses}`}
        style={{
          backgroundColor: checked
            ? 'var(--fl-accent)'
            : 'var(--fl-switch-off-track)',
          borderColor: checked
            ? 'var(--fl-accent)'
            : 'var(--fl-switch-off-border)',
        }}
      >
        <span
          className={`inline-block rounded-full transition-transform duration-150 ${thumbClasses}`}
          style={{
            backgroundColor: checked
              ? 'var(--fl-switch-on-thumb)'
              : 'var(--fl-switch-off-thumb)',
            transform: translateStyle,
          }}
        />
      </span>
    </button>
  );
}
