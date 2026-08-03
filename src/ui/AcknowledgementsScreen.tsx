export function AcknowledgementsScreen({ onBack }: { onBack: () => void }) {
  return (
    <main className="screen acknowledgements-screen">
      <header className="top-bar">
        <button className="icon-button" type="button" onClick={onBack} aria-label="Back">←</button>
        <h1>Acknowledgements</h1>
        <span className="top-bar-spacer" />
      </header>
      <section className="setting-card prose-card">
        <h2>FreePats World Percussion</h2>
        <p>
          The bundled clave and conga sounds come from the FreePats World Percussion sound bank,
          based on recordings from the Versilian Community Sample Library.
        </p>
        <p>Released under the Creative Commons CC0 1.0 public-domain dedication.</p>
        <a href="https://freepats.zenvoid.org/Percussion/world-and-rare-percussion.html" target="_blank" rel="noreferrer">View the source project</a>
        <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noreferrer">Read the CC0 dedication</a>
      </section>
      <section className="setting-card prose-card">
        <h2>Open-source software</h2>
        <p>This application is built with React, TypeScript, Vite, Dexie, Supabase JS, and Workbox.</p>
      </section>
    </main>
  )
}
