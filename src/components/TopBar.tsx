import type { ActiveTab } from '../types/dashboard';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onTriggerEpisode: () => void;
  isTriggering: boolean;
}

export function TopBar({ activeTab, onSelectTab, onTriggerEpisode, isTriggering }: TopBarProps) {
  const navItems: Array<{ id: ActiveTab; label: string; mobileLabel?: string }> = [
    { id: 'brain', label: 'Brain' },
    { id: 'interactions', label: 'Interactions', mobileLabel: 'Chat' },
    { id: 'analytics', label: 'Analytics' },
    { id: 'ops', label: 'Operations', mobileLabel: 'Ops' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <header className="bg-slate-900/90 backdrop-blur border-b border-slate-800 sticky top-0 z-30">
      <div className="max-w-[1360px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-6">
        <a
          href="#brain"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('brain');
          }}
          className="text-sm sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          Three Minds
        </a>

        <nav aria-label="Primary navigation" className="flex items-center gap-2 sm:gap-5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`py-2 text-[11px] sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                  active
                    ? 'border-slate-100 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.mobileLabel ? (
                  <>
                    <span className="hidden sm:inline">{item.label}</span>
                    <span className="sm:hidden">{item.mobileLabel}</span>
                  </>
                ) : (
                  item.label
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onTriggerEpisode}
            disabled={isTriggering}
            className="px-3 sm:px-4 py-2 text-xs font-semibold text-slate-950 bg-slate-100 rounded-md hover:bg-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isTriggering ? 'Queuing...' : (
              <>
                <span className="hidden sm:inline">Generate Episode</span>
                <span className="sm:hidden">Run</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
