import * as React from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

function extractLabel(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractLabel).join("");
  if (React.isValidElement(node)) {
    return extractLabel((node.props as { children?: React.ReactNode }).children);
  }
  return "";
}

export interface OptionItem {
  value: string;
  label: string;
  disabled?: boolean;
  group?: string;
}

function extractOptions(children: React.ReactNode, currentGroup?: string): OptionItem[] {
  const options: OptionItem[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === "option") {
      const p = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      const val = p.value !== undefined ? String(p.value) : extractLabel(p.children);
      const label = extractLabel(p.children) || val;
      options.push({
        value: val,
        label,
        disabled: Boolean(p.disabled),
        group: currentGroup,
      });
    } else if (child.type === "optgroup") {
      const p = child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement>;
      options.push(...extractOptions(p.children, p.label));
    }
  });
  return options;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
  compact?: boolean;
  placeholder?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      className,
      hasError,
      compact = false,
      placeholder,
      children,
      id,
      name,
      value,
      defaultValue,
      onChange,
      onBlur,
      disabled,
      required: _required,
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      ...props
    },
    ref,
  ) => {
    const nativeSelectRef = React.useRef<HTMLSelectElement>(null);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    const containerRef = React.useRef<HTMLDivElement>(null);
    const [isOpen, setIsOpen] = React.useState(false);
    const [openUpward, setOpenUpward] = React.useState(false);
    const [menuMaxHeight, setMenuMaxHeight] = React.useState<number>(240);
    const [highlightedIndex, setHighlightedIndex] = React.useState(-1);

    // Merge external ref with nativeSelectRef
    React.useImperativeHandle(ref, () => nativeSelectRef.current as HTMLSelectElement);

    const options = React.useMemo(() => extractOptions(children), [children]);

    const updateDropdownPlacement = React.useCallback(() => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      let boundTop = 8;
      let boundBottom = window.innerHeight - 8;

      let parent = trigger.parentElement;
      while (parent) {
        const style = window.getComputedStyle(parent);
        if (
          style.overflowY === "auto" ||
          style.overflowY === "scroll" ||
          style.overflowY === "hidden"
        ) {
          const pRect = parent.getBoundingClientRect();
          if (pRect.height > 0 && parent !== document.body && parent !== document.documentElement) {
            boundTop = Math.max(boundTop, pRect.top + 4);
            boundBottom = Math.min(boundBottom, pRect.bottom - 4);
          }
        }
        parent = parent.parentElement;
      }

      const spaceBelow = Math.max(0, boundBottom - rect.bottom - 4);
      const spaceAbove = Math.max(0, rect.top - boundTop - 4);
      const estimatedHeight = Math.min(240, Math.max(120, options.length * 36 + 12));
      const shouldFlipUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
      setOpenUpward(shouldFlipUp);
      const available = shouldFlipUp ? spaceAbove : spaceBelow;
      setMenuMaxHeight(Math.max(110, Math.min(240, Math.floor(available))));
    }, [options.length]);

    React.useLayoutEffect(() => {
      if (!isOpen) return;
      updateDropdownPlacement();
      window.addEventListener("resize", updateDropdownPlacement);
      window.addEventListener("scroll", updateDropdownPlacement, true);
      return () => {
        window.removeEventListener("resize", updateDropdownPlacement);
        window.removeEventListener("scroll", updateDropdownPlacement, true);
      };
    }, [isOpen, updateDropdownPlacement]);

    const isControlled = value !== undefined;
    const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(() => {
      if (defaultValue !== undefined) return String(defaultValue);
      return options[0]?.value ?? "";
    });

    React.useEffect(() => {
      if (isControlled || defaultValue !== undefined) return;
      if (options.length > 0 && !options.some((o) => o.value === uncontrolledValue)) {
        const firstEnabled = options.find((o) => !o.disabled) || options[0];
        if (firstEnabled) {
          setUncontrolledValue(firstEnabled.value);
        }
      }
    }, [isControlled, defaultValue, options, uncontrolledValue]);

    const currentValue = isControlled ? String(value) : uncontrolledValue;

    // Find the currently selected option
    const selectedOption = React.useMemo(() => {
      return options.find((opt) => opt.value === currentValue);
    }, [options, currentValue]);

    const displayLabel = selectedOption?.label || placeholder || (options[0]?.label ?? "");

    // Close on outside click
    React.useEffect(() => {
      if (!isOpen) return;
      const handleClickOutside = (e: MouseEvent) => {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
          setIsOpen(false);
        }
      };
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [isOpen]);

    const findNextEnabledIndex = (start: number, step: 1 | -1): number => {
      if (options.length === 0) return -1;
      for (let offset = 1; offset <= options.length; offset += 1) {
        const idx = (start + step * offset + options.length) % options.length;
        if (!options[idx]?.disabled) {
          return idx;
        }
      }
      return -1;
    };

    // Handle Option Selection
    const handleSelectOption = (optVal: string) => {
      if (disabled) return;
      if (!isControlled) {
        setUncontrolledValue(optVal);
      }
      setIsOpen(false);

      if (nativeSelectRef.current) {
        nativeSelectRef.current.value = optVal;
        const changeEvent = new Event("change", { bubbles: true });
        nativeSelectRef.current.dispatchEvent(changeEvent);
      }
    };

    // When the native select triggers an onChange (e.g. from Playwright .selectOption())
    const handleNativeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
      if (!isControlled) {
        setUncontrolledValue(e.target.value);
      }
      onChange?.(e);
    };

    // Keyboard navigation
    const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;

      if (e.key === "ArrowDown" || e.key === "Down") {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          const currIdx = options.findIndex((o) => o.value === currentValue && !o.disabled);
          setHighlightedIndex(currIdx >= 0 ? currIdx : findNextEnabledIndex(-1, 1));
        } else {
          const base = highlightedIndex >= 0 ? highlightedIndex : -1;
          setHighlightedIndex(findNextEnabledIndex(base, 1));
        }
      } else if (e.key === "ArrowUp" || e.key === "Up") {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          const currIdx = options.findIndex((o) => o.value === currentValue && !o.disabled);
          setHighlightedIndex(currIdx >= 0 ? currIdx : findNextEnabledIndex(0, -1));
        } else {
          const base = highlightedIndex >= 0 ? highlightedIndex : 0;
          setHighlightedIndex(findNextEnabledIndex(base, -1));
        }
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          const currIdx = options.findIndex((o) => o.value === currentValue && !o.disabled);
          setHighlightedIndex(currIdx >= 0 ? currIdx : findNextEnabledIndex(-1, 1));
        } else if (highlightedIndex >= 0 && options[highlightedIndex] && !options[highlightedIndex].disabled) {
          handleSelectOption(options[highlightedIndex].value);
        } else {
          setIsOpen(false);
        }
      } else if (e.key === "Escape") {
        if (isOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsOpen(false);
        }
      } else if (e.key === "Tab") {
        setIsOpen(false);
      }
    };

    return (
      <div ref={containerRef} className={cn("relative w-full", isOpen && "z-50")}>
        {/* Hidden but fully attached native select for Playwright, form submission & accessibility */}
        <select
          ref={nativeSelectRef}
          id={id}
          name={name}
          value={currentValue}
          onChange={handleNativeChange}
          onFocus={() => triggerRef.current?.focus()}
          disabled={disabled}
          tabIndex={-1}
          aria-hidden="true"
          className="absolute inset-0 -z-10 h-full w-full opacity-0 pointer-events-none"
          {...props}
        >
          {children}
        </select>

        {/* Custom Styled Trigger Button */}
        <button
          ref={triggerRef}
          type="button"
          id={id ? `${id}-custom-trigger` : undefined}
          disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setIsOpen((prev) => {
              const next = !prev;
              if (next) {
                const currIdx = options.findIndex((o) => o.value === currentValue && !o.disabled);
                setHighlightedIndex(currIdx >= 0 ? currIdx : findNextEnabledIndex(-1, 1));
              }
              return next;
            });
          }}
          onBlur={onBlur as unknown as React.FocusEventHandler<HTMLButtonElement>}
          onKeyDown={handleKeyDown}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className={cn(
            "group flex w-full items-center justify-between rounded-[4px] border bg-white px-3 text-left font-normal transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 select-none",
            compact ? "h-8 text-[0.78125rem]" : "h-9 text-[0.8125rem]",
            hasError
              ? "border-red-500 focus-visible:border-red-500 focus-visible:ring-red-500/20"
              : isOpen
                ? "border-blue-600 ring-1 ring-blue-600/20"
                : "border-slate-300 hover:border-slate-400 focus-visible:border-blue-600",
            className,
          )}
        >
          <span className="truncate text-slate-800">
            {displayLabel}
          </span>
          <ChevronDown
            className={cn(
              "ml-2 h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-hover:text-slate-600",
              isOpen && "rotate-180 text-blue-600",
            )}
            aria-hidden="true"
          />
        </button>

        {/* Custom Floating Options Menu */}
        {isOpen && (
          <div
            role="listbox"
            tabIndex={-1}
            style={{ maxHeight: `${menuMaxHeight}px` }}
            data-direction={openUpward ? "up" : "down"}
            className={cn(
              "absolute left-0 right-0 z-50 overflow-y-auto rounded-[6px] border border-slate-200 bg-white p-1 shadow-xl ring-1 ring-black/5",
              openUpward ? "bottom-full mb-1" : "top-full mt-1",
            )}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === currentValue;
              const isHighlighted = idx === highlightedIndex;
              const showGroupHeader = Boolean(opt.group) && opt.group !== options[idx - 1]?.group;

              return (
                <React.Fragment key={`${opt.group || "root"}-${opt.value}-${idx}`}>
                  {showGroupHeader ? (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {opt.group}
                    </div>
                  ) : null}
                  <div
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => !opt.disabled && handleSelectOption(opt.value)}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between rounded-[4px] px-2.5 py-1.5 text-[0.8125rem] transition-colors select-none",
                      isSelected
                        ? "bg-blue-50 font-medium text-blue-700"
                        : isHighlighted
                          ? "bg-slate-100 text-slate-900"
                          : "text-slate-700 hover:bg-slate-100 hover:text-slate-900",
                      opt.disabled && "cursor-not-allowed opacity-40 hover:bg-transparent",
                    )}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="ml-2 h-4 w-4 shrink-0 text-blue-600" />}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>
    );
  },
);
Select.displayName = "Select";
