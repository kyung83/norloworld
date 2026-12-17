import { useState, useEffect, useCallback, useRef } from "react";
import PropTypes from "prop-types";
import { endPoint } from "../coachingApi";
import { formatCost, maxCostCents, parseCallIn, parseCostCents } from "../incidentEdit";
import axios from "axios";
import ComboBox from "./ComboBox";
import ComboBoxGroup from "./ComboBoxGroup";
import Spinner from "./Spinner";

const readFileAsBase64 = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = (error) => reject(error);
  });
};


// The dropdown data (drivers / users / coaching types) changes rarely, but the
// Google Apps Script backend can take 30-60s when it is queued behind the
// account's other scheduled scripts. So we keep our own copy in the browser and
// render the form from it instantly, then quietly refresh it in the background.
const LS_KEY = "norlo_coaching_dropdowns_v1";

const isUsablePayload = (d) =>
  !!d &&
  !d.error &&
  Array.isArray(d.drivers) &&
  Array.isArray(d.users) &&
  Array.isArray(d.types);

const loadCachedDropdowns = () => {
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isUsablePayload(parsed) ? parsed : null;
  } catch (e) {
    return null; // private browsing, blocked storage, corrupt entry
  }
};

const saveCachedDropdowns = (d) => {
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(d));
  } catch (e) {
    /* storage full or blocked - not fatal, the form still works */
  }
};

// Keep the ID across automatic and manual retries of an unchanged draft.
const newSubmissionId = () => {
  try {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
  } catch (e) {
    /* older browser - fall through */
  }
  return "sub-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
};

const getTodayDate = () => new Date().toISOString().split("T")[0];

// A positive gold star can be flagged as Driver of the Month or a clean
// inspection. The flag only changes the type written to column E; the
// coaching DB's _type_map keeps both in the Gold Star category and _points
// scores them at 2. Neither value is on the Types tab, so they only ever
// arrive through these checkboxes.
const GOLD_STAR = "positive gold star";
const GOLD_STAR_FLAGS = [
  { type: "positive gold star - driver of the month", label: "Driver of the Month" },
  { type: "positive gold star - clean inspection", label: "Clean Inspection" },
];
const isGoldStarFlag = (name) => GOLD_STAR_FLAGS.some((f) => f.type === name);
const isGoldStar = (item) => (item?.name || "").trim().toLowerCase() === GOLD_STAR;

const formatDateForDescription = (dateValue) => {
  if (!dateValue) return "";
  const [year, month, day] = dateValue.split("-");
  return `${month}/${day}/${year}`;
};

const formatTimeForDescription = (timeValue) => {
  if (!timeValue) return "";
  const [hours, minutes] = timeValue.split(":");
  const date = new Date();
  date.setHours(Number(hours));
  date.setMinutes(Number(minutes));
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

function SectionLabel({ children }) {
  return (
    <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-emerald-700">
      {children}
    </p>
  );
}

function Field({ label, required, children }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium text-slate-700">
        {required && <span className="mr-0.5 text-red-500">*</span>}
        {label}
      </label>
      {children}
    </div>
  );
}

export default function MainForm({ record = null, onSaved, onBusy }) {
  const editing = Boolean(record);
  const savedCall = parseCallIn(record?.description);
  const [selectedDriver, setSelectedDriver] = useState(record ? { name: record.driverName } : {});
  const [selectedIncident, setSelectedIncident] = useState(
    record ? { name: isGoldStarFlag(record.incident) ? GOLD_STAR : record.incident } : null);
  const [goldStarFlag, setGoldStarFlag] = useState(isGoldStarFlag(record?.incident) ? record.incident : "");
  const goldStar = isGoldStar(selectedIncident);
  const incidentType = goldStar && goldStarFlag ? goldStarFlag : selectedIncident?.name || "";
  const [selectedHomeTerminal, setHomeTerminal] = useState(record?.homeTerminal || "");
  const [submittedBy, setSubmittedBy] = useState(record ? { name: record.submittedBy } : {});
  const [updatedBy, setUpdatedBy] = useState(null);
  const [description, setDescription] = useState(record?.description || "");
  const [costInput, setCostInput] = useState("");
  const hasCost = costInput.trim() !== "";
  const cents = parseCostCents(costInput);
  const newTotal = (record?.totalCostCents ?? 0) + (cents ?? 0);
  const invalidCost = hasCost && (cents === null || (editing && cents === 0) || newTotal > maxCostCents);
  let costFeedback = editing ? "" : "Leave blank if the cost is unknown.";
  if (record?.costNeedsReview) {
    costFeedback = "Review the saved amount in column G of the incident log before adding a cost.";
  } else if (newTotal > maxCostCents) {
    costFeedback = "The total is too large to store to the cent.";
  } else if (invalidCost) {
    costFeedback = "Enter " + (editing ? "a positive amount" : "zero or a positive amount") + " with up to two decimal places.";
  } else if (editing && hasCost) {
    costFeedback = "New total · " + formatCost(newTotal);
  }
  const [contactMethod, setContactMethod] = useState(record?.contactMethod || "");
  const initialDate = editing ? "" : getTodayDate();
  const [calledInDate, setCalledInDate] = useState(savedCall?.[0] || initialDate);
  const [calledInTime, setCalledInTime] = useState(savedCall?.[1] || "");
  const [scheduledStartDate, setScheduledStartDate] = useState(savedCall?.[2] || initialDate);
  const [scheduledStartTime, setScheduledStartTime] = useState(savedCall?.[3] || "");
  const [fileData, setFileData] = useState([]);
  const [postLoading, setPostLoading] = useState(false);
  const [warning, setWarning] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const saving = useRef(false);
  const attempt = useRef(null);
  const isCallIn = /call-?in/i.test(selectedIncident?.name?.replace(/\s+/g, "") || "");
  const structuredCall = isCallIn && !(editing && record.incident === selectedIncident?.name && !savedCall);
  const parts = [calledInDate, calledInTime, scheduledStartDate, scheduledStartTime];
  const originalTimes = savedCall && savedCall.every((v, i) => v === parts[i]);
  const generated = "Driver called in on " + formatDateForDescription(calledInDate) +
    " at " + formatTimeForDescription(calledInTime) + ". Driver was scheduled to start on " +
    formatDateForDescription(scheduledStartDate) + " at " + formatTimeForDescription(scheduledStartTime) + ".";
  const finalDescription = structuredCall ? (originalTimes ? record.description : generated) : description;
  const isSubmitDisabled = editing ? !updatedBy?.name : !submittedBy?.name || !contactMethod || !finalDescription;

  // Start from whatever the browser already has, so the form can render on the
  // first paint even while the network request is still in flight.
  const [cachedData, setCachedData] = useState(loadCachedDropdowns);

  const [liveData, setLiveData] = useState(null);
  const [loading, setLoading] = useState(true);

  // Google intermittently answers this endpoint with an HTML page reading
  // "Sorry, unable to open the file at this time" — and sends it with an
  // HTTP 200, so it looks like success. It is a Drive-side hiccup, not a
  // real failure, and a retry a moment later almost always works. So we
  // attempt up to MAX_ATTEMPTS times before giving up, checking the SHAPE
  // of what came back rather than trusting the status code.
  const loadDropdowns = useCallback(async () => {
    const MAX_ATTEMPTS = 4;
    setLoading(true);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await axios.get(endPoint + "?route=getIncidentTypes", {
          timeout: 60000,
        });
        if (isUsablePayload(res?.data)) {
          setLiveData(res.data);
          saveCachedDropdowns(res.data);
          setCachedData(res.data);
          setLoading(false);
          return;
        }
        // Wrong shape: HTML error page, or an {error:...} body. Retry.
      } catch (e) {
        // Network error or timeout. Retry.
      }

      if (attempt < MAX_ATTEMPTS) {
        // Back off a little further each time: 1.5s, 3s, 4.5s.
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadDropdowns();
  }, [loadDropdowns]);

  const refetchTypes = loadDropdowns;

  // Prefer the live response; fall back to the stored copy.
  const formData = liveData || cachedData;
  const usingCachedCopy = !liveData && !!cachedData;

  useEffect(() => {
    if (editing || !selectedDriver?.name) return;
    const driver = formData?.drivers?.find((d) => d[0] === selectedDriver.name);
    if (driver) setHomeTerminal(driver[1]);
  }, [editing, selectedDriver, formData]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving.current) return;
    const fields = {
      homeTerminal: selectedHomeTerminal, incident: incidentType,
      description: finalDescription, contactMethod,
    };
    const changes = Object.fromEntries(Object.entries(fields).filter(([k,v]) => !editing || v !== record[k]));
    if (!selectedDriver?.name || isSubmitDisabled || Object.values(changes).some(v => !v.trim()) ||
        (structuredCall && parts.some(v => !v))) {
      setWarning(true);
      return;
    }
    if (invalidCost) return;
    if (editing && !Object.keys(changes).length && !fileData.length && !hasCost) {
      onSaved("No changes to " + record.id + ".");
      return;
    }
    saving.current = true;
    setPostLoading(true);
    onBusy(true);
    setWarning(false);
    setSubmitError("");
    try {
      const files = await Promise.all(fileData.map(async file => ({
        content: await readFileAsBase64(file), contentType: file.type || "application/octet-stream", fileName: file.name,
      })));
      const request = editing
        ? { id: record.id, revision: record.revision, updatedBy: updatedBy.name, changes, file: files }
        : { ...fields, driverName: selectedDriver.name, submittedBy: submittedBy.name, file: files };
      if (hasCost) request[editing ? "additionalCostCents" : "initialCostCents"] = cents;
      const signature = JSON.stringify(request);
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, submissionId: newSubmissionId(), datetime: new Date().toISOString() };
      }
      request.submissionId = attempt.current.submissionId;
      if (!editing) request.datetime = attempt.current.datetime;
      const route = editing ? "updateIncident" : "createIncident";
      for (let retry = 0; retry < 3; retry++) {
        let result;
        try {
          const response = await axios.post(endPoint + "?route=" + route, JSON.stringify(request),
            { timeout: 60000, headers: { "Content-Type": "text/plain;charset=UTF-8" } });
          result = response.data;
        } catch { /* A lost response can be retried with the same request ID. */ }
        if (result?.status === "ok") {
          onSaved(editing ? (result.unchanged ? "No changes to " : "Changes saved to ") + record.id + "."
            : "Coaching record submitted successfully!");
          return;
        }
        if (result?.status === "error" && !result.retryable) {
          setSubmitError(result.message || "The server rejected the submission.");
          return;
        }
        if (retry < 2) await new Promise(resolve => setTimeout(resolve, 1500 * (retry + 1)));
      }
      setSubmitError("Could not confirm the save. Your entries are still here. Retry to check the same submission.");
    } catch {
      setSubmitError("Could not read the selected files. Select the attachments again and retry.");
    } finally {
      saving.current = false;
      setPostLoading(false);
      onBusy(false);
    }
  }

  // ---- Load states -------------------------------------------------
  // The backend returns HTTP 200 with an {error:"..."} body when it fails,
  // so a bad payload has to be detected by shape, not by HTTP status.
  //
  // If we have a stored copy we show the form straight away and let the
  // refresh happen in the background. Only a first-ever visit with no
  // stored copy ever sees the spinner.
  if (!formData && loading) return <Spinner />;

  if (!formData) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold">The form could not load its data.</p>
        <p className="mt-1 text-amber-800">
          Google&rsquo;s servers turned down several attempts in a row. This is a
          temporary problem on their end, not with anything you did. Press Try
          again — it usually works within a few seconds.
        </p>
        <button
          type="button"
          onClick={() => refetchTypes()}
          className="mt-4 rounded-lg bg-amber-700 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-600"
        >
          Try again
        </button>
      </div>
    );
  }

  const types = formData.types.map(group => ({
    ...group, items: (group.items || []).map(name => ({ id: name, name })),
  }));
  const savedType = isGoldStarFlag(record?.incident) ? GOLD_STAR : record?.incident;
  if (savedType && !types.some(group => group.items.some(item => item.name === savedType))) {
    types.push({ columnName: "Saved coaching type", items: [{ id: savedType, name: savedType }] });
  }
  const inputClass =
    "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30";

  return (
    <form onSubmit={handleSubmit} noValidate>
      <fieldset disabled={postLoading} className="space-y-6">

      {/* Shown only when we are rendering from the stored copy while a
          refresh is still running, or when the refresh failed outright. */}
      {usingCachedCopy && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
          {loading ? (
            <>
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-slate-500" />
              Updating driver and user lists in the background — the form is ready to use.
            </>
          ) : (
            <>
              <span>Showing the last known driver and user lists. Could not reach the server to refresh them.</span>
              <button
                type="button"
                onClick={() => refetchTypes()}
                className="ml-auto shrink-0 rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-100"
              >
                Refresh
              </button>
            </>
          )}
        </div>
      )}

      {/* Driver Info */}
      <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 space-y-4">
        <SectionLabel>Driver Information</SectionLabel>
        {editing ? <Field label="Driver"><span>{record.driverName}</span></Field> : <ComboBox
          title="Driver Name"
          required
          items={formData.drivers.map((driver, i) => ({ id: i, name: driver[0] }))}
          selectedPerson={selectedDriver}
          setSelectedPerson={setSelectedDriver}
        />}
        <Field label="Home Terminal" required>
          <input
            type="text"
            value={selectedHomeTerminal}
            onChange={(e) => setHomeTerminal(e.target.value)}
            className={inputClass}
            placeholder="Auto-fills from driver selection"
          />
        </Field>
      </div>

      {/* Coaching Details */}
      <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 space-y-4">
        <SectionLabel>Coaching Details</SectionLabel>
        <ComboBoxGroup
          title="Coaching Type"
          required
          items={types}
          selectedPerson={selectedIncident}
          setSelectedPerson={(item) => {
            setSelectedIncident(item);
            if (!isGoldStar(item)) setGoldStarFlag("");
          }}
        />

        {goldStar && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
            <h3 className="text-sm font-semibold text-emerald-900">Gold Star Details</h3>
            <p className="mt-1 text-xs text-emerald-700">
              Check one if this gold star is for Driver of the Month or a clean inspection. Leave both unchecked for any other recognition.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:gap-6">
              {GOLD_STAR_FLAGS.map((flag) => (
                <label key={flag.type} className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={goldStarFlag === flag.type}
                    onChange={(e) => setGoldStarFlag(e.target.checked ? flag.type : "")}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  {flag.label}
                </label>
              ))}
            </div>
          </div>
        )}

        {structuredCall && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
            <h3 className="text-sm font-semibold text-emerald-900">Call-in Details</h3>
            <p className="mt-1 text-xs text-emerald-700">
              Fill in the times below — the description will be generated automatically.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Date driver called in" required>
                <input type="date" value={calledInDate} onChange={(e) => setCalledInDate(e.target.value)} className={inputClass} />
              </Field>
              <Field label="Time driver called in" required>
                <input type="time" value={calledInTime} onChange={(e) => setCalledInTime(e.target.value)} className={inputClass} />
              </Field>
              <Field label="Date driver was scheduled to start" required>
                <input type="date" value={scheduledStartDate} onChange={(e) => setScheduledStartDate(e.target.value)} className={inputClass} />
              </Field>
              <Field label="Time driver was scheduled to start" required>
                <input type="time" value={scheduledStartTime} onChange={(e) => setScheduledStartTime(e.target.value)} className={inputClass} />
              </Field>
            </div>
          </div>
        )}

        <Field label="Description" required>
          <textarea
            rows={4}
            onChange={(e) => setDescription(e.target.value)}
            value={finalDescription}
            readOnly={structuredCall}
            placeholder={structuredCall ? "" : "Describe the coaching incident…"}
            className={`${inputClass} resize-none ${structuredCall ? "cursor-not-allowed bg-slate-100 text-slate-500" : ""}`}
          />
        </Field>
        <div className="space-y-2">
          {editing && <p className="text-sm text-slate-700">Current total · <strong>{
            record.costNeedsReview ? "Needs review" :
              record.totalCostCents == null ? "No cost recorded" : formatCost(record.totalCostCents)
          }</strong></p>}
          <label className="block text-sm font-medium text-slate-700" htmlFor="incident-cost">
            {editing ? "Additional cost" : "Initial cost"} (optional)
          </label>
          <input id="incident-cost" type="text" inputMode="decimal" placeholder="$0.00"
            value={costInput} onChange={e => setCostInput(e.target.value)} disabled={record?.costNeedsReview}
            aria-invalid={invalidCost} aria-describedby="cost-feedback" className={inputClass} />
          <p id="cost-feedback" aria-live="polite" className={invalidCost ? "text-sm text-red-700" : "text-sm text-slate-600"}>
            {costFeedback}
          </p>
        </div>
      </div>

      {/* Submission Info */}
      <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 space-y-4">
        <SectionLabel>Submission Info</SectionLabel>

        {editing && (
          <div className="text-sm text-slate-600">Originally submitted by {record.submittedBy || "unknown"} · {record.dateLabel}</div>
        )}
        <ComboBox
          title={editing ? "Updated by" : "Submitted By"}
          required
          items={formData.users.map((name, i) => ({ id: i, name }))}
          selectedPerson={editing ? updatedBy : submittedBy}
          setSelectedPerson={editing ? setUpdatedBy : setSubmittedBy}
        />

        <Field label="Made contact with driver regarding this coaching by" required>
          <select
            value={contactMethod}
            onChange={(e) => setContactMethod(e.target.value)}
            className={inputClass}
          >
            <option value="">-- Select contact method --</option>
            {record?.contactMethod && !["Phone conversation", "ASR Message", "In Person"].includes(record.contactMethod) &&
              <option value={record.contactMethod}>{record.contactMethod}</option>}
            <option value="Phone conversation">Phone conversation</option>
            <option value="ASR Message">ASR Message</option>
            <option value="In Person">In Person</option>
          </select>
        </Field>

        <Field label="Attachment (optional)">
          {record?.attachments.map((url, i) => /^https?:\/\//i.test(url) &&
            <a key={url + i} className="text-emerald-700 underline" href={url} target="_blank" rel="noreferrer">
              Existing attachment {i + 1}
            </a>)}
          <input
            type="file"
            onChange={e => setFileData(Array.from(e.target.files || []))}
            multiple
            className="mt-1 block w-full text-sm text-slate-500
              file:mr-4 file:rounded-lg file:border file:border-slate-300
              file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium
              file:text-slate-700 hover:file:bg-emerald-50 hover:file:text-emerald-700
              hover:file:border-emerald-300 hover:file:cursor-pointer"
          />
        </Field>
      </div>

      {warning && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <svg className="h-4 w-4 shrink-0" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          Please complete all required fields marked with *.
        </div>
      )}

      {submitError && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <svg className="mt-0.5 h-4 w-4 shrink-0" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          <span>{submitError}</span>
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        {isSubmitDisabled && !postLoading && (
          <p className="text-xs text-slate-400 italic">
            Complete all required fields to enable the submit button.
          </p>
        )}
        <button
          type="submit"
          disabled={isSubmitDisabled || invalidCost || postLoading}
          className={`ml-auto rounded-lg px-8 py-2.5 text-sm font-semibold shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
            isSubmitDisabled || invalidCost || postLoading
              ? "cursor-not-allowed bg-slate-200 text-slate-400"
              : "bg-emerald-700 text-white hover:bg-emerald-600 focus-visible:outline-emerald-600"
          }`}
        >
          {postLoading ? "Saving…" : editing ? "Save changes" : "Submit Coaching Record"}
        </button>
      </div>
      </fieldset>
    </form>
  );
}

MainForm.propTypes = { record: PropTypes.object, onSaved: PropTypes.func.isRequired, onBusy: PropTypes.func.isRequired };
SectionLabel.propTypes = { children: PropTypes.node };
Field.propTypes = { children: PropTypes.node, label: PropTypes.string, required: PropTypes.bool };
