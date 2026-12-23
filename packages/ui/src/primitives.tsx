import {
  Accordion as BaseAccordion,
  Checkbox as BaseCheckbox,
  Dialog as BaseDialog,
  Popover as BasePopover,
  Progress as BaseProgress,
  Radio as BaseRadio,
  RadioGroup as BaseRadioGroup,
  Select as BaseSelect,
  Separator as BaseSeparator,
  Slider as BaseSlider,
  Switch as BaseSwitch,
  Tabs as BaseTabs,
  Tooltip as BaseTooltip,
} from '@base-ui/react';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { Check, ChevronDown, ChevronRight, Loader2, X } from 'lucide-react';
import type * as React from 'react';

export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

/* ─── Button ─── */
export const buttonVariants = cva('ds-btn', {
  variants: {
    variant: {
      primary: 'ds-btn-primary',
      secondary: 'ds-btn-secondary',
      outline: 'ds-btn-outline',
      ghost: 'ds-btn-ghost',
      destructive: 'ds-btn-destructive',
      link: 'ds-btn-link',
    },
    size: {
      sm: 'ds-btn-sm',
      md: 'ds-btn-md',
      lg: 'ds-btn-lg',
      icon: 'ds-btn-icon',
    },
  },
  defaultVariants: {
    variant: 'outline',
    size: 'md',
  },
});

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  type = 'button',
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading && <Loader2 size={13} className="ds-spin" />}
      {children}
    </button>
  );
}

/* ─── Badge ─── */
export const badgeVariants = cva('ds-badge', {
  variants: {
    variant: {
      default: 'ds-badge-default',
      accent: 'ds-badge-accent',
      outline: 'ds-badge-outline',
      success: 'ds-badge-success',
      warning: 'ds-badge-warning',
      danger: 'ds-badge-danger',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

/* ─── Input & Textarea ─── */
/** What the user types stays as it is. */
const AS_TYPED = { spellCheck: false, autoCorrect: 'off', autoCapitalize: 'off' } as const;

export function Input({
  className,
  invalid,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input {...AS_TYPED} className={cn('ds-input', invalid && 'ds-input-invalid', className)} {...props} />;
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...AS_TYPED} className={cn('ds-textarea', className)} {...props} />;
}

/* ─── Switch ─── */
export function Switch({
  checked,
  onCheckedChange,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <BaseSwitch.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn('ds-switch', className)}
    >
      <BaseSwitch.Thumb className="ds-switch-thumb" />
    </BaseSwitch.Root>
  );
}

/* ─── Checkbox ─── */
export function Checkbox({
  checked,
  onCheckedChange,
  disabled,
  label,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('ds-checkbox-label', disabled && 'ds-disabled', className)}>
      <BaseCheckbox.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className="ds-checkbox"
      >
        <BaseCheckbox.Indicator className="ds-checkbox-indicator">
          <Check size={11} strokeWidth={2.8} />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      {label && <span>{label}</span>}
    </label>
  );
}

/* ─── Radio Group ─── */
export function RadioGroup({
  value,
  onValueChange,
  options,
  className,
}: {
  value: string;
  onValueChange: (val: string) => void;
  options: Array<{ value: string; label: string; description?: string }>;
  className?: string;
}) {
  return (
    <BaseRadioGroup
      value={value}
      onValueChange={(v) => {
        if (typeof v === 'string') onValueChange(v);
      }}
      className={cn('ds-radio-group', className)}
    >
      {options.map((opt) => (
        <label key={opt.value} className="ds-radio-item">
          <BaseRadio.Root value={opt.value} className="ds-radio">
            <BaseRadio.Indicator className="ds-radio-dot" />
          </BaseRadio.Root>
          <span className="ds-radio-text">
            <span>{opt.label}</span>
            {opt.description && <small>{opt.description}</small>}
          </span>
        </label>
      ))}
    </BaseRadioGroup>
  );
}

/* ─── Slider ─── */
export function Slider({
  value,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  className,
  'aria-label': ariaLabel,
}: {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <BaseSlider.Root
      value={value}
      onValueChange={(v) => onValueChange(Array.isArray(v) ? v[0] : v)}
      min={min}
      max={max}
      step={step}
      className={cn('ds-slider', className)}
    >
      <BaseSlider.Control className="ds-slider-control">
        <BaseSlider.Track className="ds-slider-track">
          <BaseSlider.Indicator className="ds-slider-indicator" />
          <BaseSlider.Thumb className="ds-slider-thumb" aria-label={ariaLabel} />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}

/* ─── Tabs ─── */
export const Tabs = BaseTabs.Root;
export function TabsList({ className, ...props }: React.ComponentProps<typeof BaseTabs.List>) {
  return <BaseTabs.List className={cn('ds-tabs-list', className)} {...props} />;
}
export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof BaseTabs.Tab>) {
  return <BaseTabs.Tab className={cn('ds-tabs-trigger', className)} {...props} />;
}
export function TabsContent({ className, ...props }: React.ComponentProps<typeof BaseTabs.Panel>) {
  return <BaseTabs.Panel className={cn('ds-tabs-content', className)} {...props} />;
}

/* ─── Select ─── */
export function Select({
  value,
  onValueChange,
  options,
  placeholder = 'Select…',
  className,
}: {
  value: string;
  onValueChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  className?: string;
}) {
  const activeLabel = options.find((o) => o.value === value)?.label ?? placeholder;
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(v) => {
        if (typeof v === 'string') onValueChange(v);
      }}
    >
      <BaseSelect.Trigger className={cn('ds-select-trigger', className)}>
        <span className="ds-select-value">{activeLabel}</span>
        <ChevronDown size={13} className="ds-select-icon" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} className="ds-select-positioner">
          <BaseSelect.Popup className="ds-select-popup">
            {options.map((opt) => (
              <BaseSelect.Item key={opt.value} value={opt.value} className="ds-select-item">
                <BaseSelect.ItemText>{opt.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator className="ds-select-check">
                  <Check size={12} />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

/* ─── Accordion ─── */
export function Accordion({
  items,
}: {
  items: Array<{ value: string; title: string; content: React.ReactNode }>;
}) {
  return (
    <BaseAccordion.Root className="ds-accordion">
      {items.map((item) => (
        <BaseAccordion.Item key={item.value} value={item.value} className="ds-accordion-item">
          <BaseAccordion.Header className="ds-accordion-header">
            <BaseAccordion.Trigger className="ds-accordion-trigger">
              <span>{item.title}</span>
              <ChevronDown size={13} className="ds-accordion-chev" />
            </BaseAccordion.Trigger>
          </BaseAccordion.Header>
          <BaseAccordion.Panel className="ds-accordion-panel">{item.content}</BaseAccordion.Panel>
        </BaseAccordion.Item>
      ))}
    </BaseAccordion.Root>
  );
}

/* ─── Popover ─── */
export function PopoverDemo({
  triggerLabel,
  title,
  children,
}: {
  triggerLabel: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <BasePopover.Root>
      <BasePopover.Trigger className={buttonVariants({ variant: 'outline', size: 'sm' })}>
        {triggerLabel}
      </BasePopover.Trigger>
      <BasePopover.Portal>
        <BasePopover.Positioner sideOffset={6} className="ds-select-positioner">
          <BasePopover.Popup className="ds-popover-popup">
            <div className="ds-popover-title">{title}</div>
            <div className="ds-popover-body">{children}</div>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

/* ─── Tooltip ─── */
export function TooltipDemo({ label, tip }: { label: string; tip: string }) {
  return (
    <BaseTooltip.Provider delay={150}>
      <BaseTooltip.Root>
        <BaseTooltip.Trigger className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
          {label}
        </BaseTooltip.Trigger>
        <BaseTooltip.Portal>
          <BaseTooltip.Positioner sideOffset={6} className="ds-select-positioner">
            <BaseTooltip.Popup className="ds-tooltip-popup">{tip}</BaseTooltip.Popup>
          </BaseTooltip.Positioner>
        </BaseTooltip.Portal>
      </BaseTooltip.Root>
    </BaseTooltip.Provider>
  );
}

/* ─── Dialog ─── */
export function DialogDemo({
  triggerLabel = 'Open Dialog',
  triggerVariant = 'outline',
  title,
  description,
  confirmLabel = 'Done',
  children,
}: {
  triggerLabel?: string;
  triggerVariant?: VariantProps<typeof buttonVariants>['variant'];
  title: string;
  description?: string;
  confirmLabel?: string;
  children?: React.ReactNode;
}) {
  return (
    <BaseDialog.Root>
      <BaseDialog.Trigger className={buttonVariants({ variant: triggerVariant, size: 'sm' })}>
        {triggerLabel}
      </BaseDialog.Trigger>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="ds-dialog-backdrop" />
        <BaseDialog.Popup className="ds-dialog-popup">
          <div className="ds-dialog-head">
            <BaseDialog.Title className="ds-dialog-title">{title}</BaseDialog.Title>
            <BaseDialog.Close className="ds-dialog-close" aria-label="Close">
              <X size={14} />
            </BaseDialog.Close>
          </div>
          {description && (
            <BaseDialog.Description className="ds-dialog-desc">{description}</BaseDialog.Description>
          )}
          {children && <div className="ds-dialog-body">{children}</div>}
          <div className="ds-dialog-footer">
            <BaseDialog.Close className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              Cancel
            </BaseDialog.Close>
            <BaseDialog.Close className={buttonVariants({ variant: 'primary', size: 'sm' })}>
              {confirmLabel}
            </BaseDialog.Close>
          </div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/* ─── Progress ─── */
export function Progress({ value, label }: { value: number; label?: string }) {
  return (
    <BaseProgress.Root value={value} className="ds-progress-root">
      {label && (
        <div className="ds-progress-head">
          <span>{label}</span>
          <span>{value}%</span>
        </div>
      )}
      <BaseProgress.Track className="ds-progress-track">
        <BaseProgress.Indicator className="ds-progress-indicator" style={{ width: `${value}%` }} />
      </BaseProgress.Track>
    </BaseProgress.Root>
  );
}

/* ─── Alert ─── */
export function Alert({
  variant = 'default',
  title,
  children,
}: {
  variant?: 'default' | 'success' | 'warning' | 'danger';
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn('ds-alert', `ds-alert-${variant}`)} role="status">
      <div className="ds-alert-title">{title}</div>
      {children && <div className="ds-alert-desc">{children}</div>}
    </div>
  );
}

/* ─── Avatar, Kbd, Skeleton, Breadcrumb ─── */
export function Avatar({ initials, color }: { initials: string; color?: string }) {
  return (
    <span className="ds-avatar" style={color ? { background: color } : undefined}>
      {initials}
    </span>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="ds-kbd">{children}</kbd>;
}

export function Skeleton({ width = '100%', height = 14 }: { width?: string | number; height?: number }) {
  return <div className="ds-skeleton" style={{ width, height }} />;
}

export function Breadcrumb({ items }: { items: string[] }) {
  return (
    <nav className="ds-breadcrumb" aria-label="Breadcrumb">
      {items.map((item, idx) => (
        <span key={item} className="ds-breadcrumb-item">
          {idx > 0 && <ChevronRight size={12} className="ds-breadcrumb-sep" />}
          <span data-current={idx === items.length - 1}>{item}</span>
        </span>
      ))}
    </nav>
  );
}

/* ─── Card ─── */
export function Card({
  className,
  fadingLines = false,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { fadingLines?: boolean }) {
  return (
    <div className={cn('ds-card', fadingLines && 'ds-card-fading', className)} {...props}>
      {fadingLines && (
        <>
          <span className="ds-card-line ds-card-line-top" aria-hidden="true" />
          <span className="ds-card-line ds-card-line-bottom" aria-hidden="true" />
        </>
      )}
      {children}
    </div>
  );
}

/* ─── Separator ─── */
export function Separator({
  orientation = 'horizontal',
  className,
}: {
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}) {
  return <BaseSeparator orientation={orientation} className={cn('ds-separator', className)} />;
}
