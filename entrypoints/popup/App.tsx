import { Settings, Shield } from 'lucide-react';
import { browser } from 'wxt/browser';

export default function App() {
  const handleOpenOptions = async () => {
    try {
      await browser.runtime.openOptionsPage();
    } catch (err) {
      console.error('Failed to open FocusLayer options page:', err);
    }
  };

  return (
    <main className="w-80 bg-neutral-950 p-4 text-neutral-100">
      <header className="flex items-center justify-between border-b border-neutral-800 pb-3">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-neutral-100" aria-hidden="true" />
          <h1 className="text-sm font-semibold tracking-tight">FocusLayer</h1>
        </div>
        <span className="rounded border border-neutral-800 bg-neutral-900 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-neutral-400">
          Scaffold
        </span>
      </header>

      <section className="py-4 text-xs leading-relaxed text-neutral-400">
        Repository and build pipeline initialized. Platform filters and controls
        will be added in upcoming steps.
      </section>

      <button
        type="button"
        onClick={handleOpenOptions}
        className="flex w-full items-center justify-center gap-2 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-100 transition-colors hover:bg-neutral-800"
      >
        <Settings className="h-3.5 w-3.5" aria-hidden="true" />
        Open Settings
      </button>
    </main>
  );
}
