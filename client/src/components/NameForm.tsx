import { useState, type FormEvent } from 'react';
import { saveName } from '../db/identity';

export function NameForm() {
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (!name) return setError('Enter your name.');
    try {
      await saveName(name);
      // Asks the browser not to clear unsynced changes when storage runs low. It may refuse.
      void navigator.storage?.persist?.();
    } catch {
      setError('This browser could not save your name. Check that it allows site storage.');
    }
  }

  return (
    <main className="welcome">
      <h1>ResilientLink</h1>
      <p>A prototype logbook for disaster responders. Do not use it in a real emergency.</p>
      <form onSubmit={submit} noValidate>
        {error && <p role="alert">{error}</p>}
        <label>
          Your name
          <input name="name" autoComplete="name" maxLength={100} aria-describedby="name-help" />
        </label>
        <p id="name-help" className="hint">
          Your name is attached to every change you make. Names are not verified.
        </p>
        <button type="submit" className="primary">
          Start logging
        </button>
      </form>
    </main>
  );
}
