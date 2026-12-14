import { useEffect, useState, type ComponentType } from "react";
import { ChevronsLeft, ChevronsRight, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SideNavItem {
  /** Value passed back to onSelect — the page's name. */
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

/**
 * Page navigation for the whole app.
 *
 * Wide screens (≥1024px): a slim icon rail that always takes 48px of layout. Hovering,
 * keyboard focus, or the pin button expands it into a labelled panel that FLOATS over the page,
 * so nothing underneath ever shifts or resizes.
 *
 * Phones and tablets (<1024px): no rail at all (so the dashboard keeps its full width); the
 * header's menu button opens the same list as a slide-over panel.
 *
 * To add a page later: add one entry to the `items` list in the route and render the page.
 */
export function SideNav({
  items,
  active,
  onSelect,
  drawerOpen,
  onDrawerClose,
}: {
  items: SideNavItem[];
  active: string;
  onSelect: (key: string) => void;
  drawerOpen: boolean;
  onDrawerClose: () => void;
}) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const expanded = hover || focused || pinned;

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDrawerClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, onDrawerClose]);

  const itemClass = (isActive: boolean) =>
    cn(
      "flex w-full items-center gap-3 rounded px-3 py-2 text-left text-xs font-medium transition-colors",
      isActive ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
    );

  return (
    <>
      <aside
        aria-label="Pages"
        className="relative hidden w-12 shrink-0 lg:block"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={(e) => {
          // Only keyboard focus expands it, so clicking an item doesn't leave it stuck open.
          try {
            if (e.target.matches(":focus-visible")) setFocused(true);
          } catch {
            setFocused(true);
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
        }}
      >
        <nav
          data-expanded={expanded}
          className={cn(
            "absolute inset-y-0 left-0 z-30 flex flex-col gap-1 overflow-hidden border-r border-border bg-console px-1.5 py-2 transition-[width] duration-150",
            expanded ? "w-52 shadow-xl" : "w-12",
          )}
        >
          {items.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              title={label}
              aria-label={label}
              aria-current={active === key ? "page" : undefined}
              onClick={() => onSelect(key)}
              className={itemClass(active === key)}
            >
              <Icon className="size-4 shrink-0" />
              {expanded && <span className="truncate">{label}</span>}
            </button>
          ))}
          <button
            type="button"
            aria-label={pinned ? "Collapse menu" : "Keep menu expanded"}
            title={pinned ? "Collapse menu" : "Keep menu expanded"}
            onClick={() => setPinned((p) => !p)}
            className="mt-auto flex w-full items-center gap-3 rounded px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {pinned ? <ChevronsLeft className="size-4 shrink-0" /> : <ChevronsRight className="size-4 shrink-0" />}
            {expanded && <span className="truncate">{pinned ? "Collapse" : "Keep open"}</span>}
          </button>
        </nav>
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Pages">
          <button type="button" aria-label="Close menu" onClick={onDrawerClose} className="absolute inset-0 bg-black/60" />
          <nav className="absolute inset-y-0 left-0 flex w-64 max-w-[80vw] flex-col gap-1 border-r border-border bg-console p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="label-micro">Pages</span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={onDrawerClose}
                className="grid size-7 place-items-center rounded text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            {items.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                aria-current={active === key ? "page" : undefined}
                onClick={() => {
                  onSelect(key);
                  onDrawerClose();
                }}
                className={itemClass(active === key)}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </nav>
        </div>
      )}
    </>
  );
}
