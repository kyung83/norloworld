import { useRef, useState } from "react";
import axios from "axios";
import MainForm from "./MainForm";
import { endPoint } from "../coachingApi";

export default function CoachingPage() {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState("");
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generation, setGeneration] = useState(0);
  const searchNumber = useRef(0);

  function resetSearch() {
    searchNumber.current++;
    setSearching(false);
    setSelected(null);
    setResults(null);
    setSearchError("");
  }

  async function search(event) {
    event.preventDefault();
    const number = ++searchNumber.current;
    setSearching(true);
    setSearchError("");
    setMessage("");
    setResults(null);
    try {
      const { data } = await axios.get(endPoint, { params: { route: "findIncidents", driver: query.trim() }, timeout: 60000 });
      if (number !== searchNumber.current) return;
      if (data?.status !== "ok" || !Array.isArray(data.records))
        throw new Error(data?.message || "Could not load incidents. Please search again.");
      setResults(data.records);
    } catch (error) {
      if (number === searchNumber.current) setSearchError(error.message);
    } finally {
      if (number === searchNumber.current) setSearching(false);
    }
  }

  function finish(text) {
    setMessage(text);
    resetSearch();
    setGeneration(value => value + 1);
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap gap-2" role="group" aria-label="Incident action">
      {[false, true].map(mode => <button type="button" key={String(mode)} disabled={saving}
        aria-pressed={editing === mode}
        className={editing === mode ? "rounded-lg bg-emerald-700 px-4 py-2 text-white" : "rounded-lg border px-4 py-2"}
        onClick={() => { if (editing !== mode) { setEditing(mode); setMessage(""); resetSearch(); } }}>
        {mode ? "Update existing incident" : "New incident"}
      </button>)}
    </div>
    {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-green-800">{message}</p>}
    {editing && !selected && <>
      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-sm font-medium">Search by driver
          <input type="search" value={query} className="mt-1 rounded border-slate-300"
            onChange={e => { resetSearch(); setQuery(e.target.value); }} placeholder="Enter a driver’s name" />
        </label>
        <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={query.trim().length < 2 || searching}>
          {searching ? "Searching…" : "Search incidents"}
        </button>
      </form>
      {searchError && <p role="alert">{searchError}</p>}
      {results?.length === 0 && <p role="status">No active incident rows match this driver.</p>}
      {results?.length > 0 && <ul className="divide-y">
        {results.map((record, index) => <li key={record.id + ":" + index}>
          <button type="button" disabled={!record.editable} className="w-full py-3 text-left disabled:text-slate-500"
            onClick={() => { setMessage(""); setSelected(record); }}>
            <strong>{record.driverName} · {record.id || "Missing incident ID"}</strong>
            <span className="block text-sm">{record.dateLabel} · {record.incident}</span>
            <span className="block truncate text-sm">{record.description.slice(0, 150)}</span>
            {!record.editable && <span>Incident ID needs review before editing.</span>}
          </button>
        </li>)}
      </ul>}
    </>}
    {selected && <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">Editing {selected.id}</h3>
      <button type="button" disabled={saving} className="text-sm underline"
        onClick={() => { resetSearch(); setMessage(""); }}>Back to search</button>
    </div>}
    {(!editing || selected) && <MainForm key={selected?.id || generation} record={selected}
      onSaved={finish} onBusy={setSaving} />}
  </div>;
}
