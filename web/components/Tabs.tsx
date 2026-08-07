'use client';

export interface TabDefinition<T extends string> {
  id: T;
  label: string;
  badge?: number;
}

export default function Tabs<T extends string>({
  tabs,
  active,
  onSelect,
}: {
  tabs: TabDefinition<T>[];
  active: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-border">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => onSelect(tab.id)}
          className={`-mb-px border-b-2 px-3 py-2 text-xs ${
            active === tab.id
              ? 'border-gray-300 text-gray-100'
              : 'border-transparent text-muted hover:text-gray-300'
          }`}
        >
          {tab.label}
          {tab.badge !== undefined && tab.badge > 0 && (
            <span className="ml-1.5 rounded-full bg-surface-hover px-1.5 py-0.5 font-mono text-[10px] text-gray-300">
              {tab.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
