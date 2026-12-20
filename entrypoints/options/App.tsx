import { SlidersHorizontal } from 'lucide-react';

export default function App() {
  return (
    <main className="min-h-screen bg-neutral-950 px-6 py-10 text-neutral-100">
      <div className="mx-auto max-w-2xl rounded-lg border border-neutral-800 bg-neutral-900/60 p-6">
        <header className="flex items-center gap-3 border-b border-neutral-800 pb-4">
          <SlidersHorizontal
            className="h-5 w-5 text-neutral-200"
            aria-hidden="true"
          />
          <div>
            <h1 className="text-base font-semibold tracking-tight">
              FocusLayer Settings
            </h1>
            <p className="text-xs text-neutral-400">
              Local-first distraction blocker — Options dashboard scaffold
            </p>
          </div>
        </header>

        <section className="pt-4 text-sm leading-relaxed text-neutral-300">
          The WXT, React, TypeScript, and Tailwind CSS scaffold is ready.
          Granular platform toggles, profiles, schedules, limits, and local
          analytics will be implemented in later steps.
        </section>
      </div>
    </main>
  );
}
