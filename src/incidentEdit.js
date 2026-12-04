// Keep older narratives editable as text unless all four values round-trip.
export function parseCallIn(description) {
  const match = /^Driver called in on (\d{2}\/\d{2}\/\d{4}) at (.+?)\. Driver was scheduled to start on (\d{2}\/\d{2}\/\d{4}) at (.+?)\.$/.exec(description || "");
  if (!match) return null;
  const result = [];
  for (const i of [1, 3]) {
    const [month, day, year] = match[i].split("/");
    const iso = [year, month, day].join("-");
    const date = new Date(iso + "T12:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
    const time = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(match[i + 1].trim());
    if (!time || +time[2] > 59) return null;
    let hour = Number(time[1]);
    if (time[3]) {
      if (hour < 1 || hour > 12) return null;
      hour = hour % 12 + (time[3].toUpperCase() === "PM" ? 12 : 0);
    } else if (hour > 23) return null;
    result.push(iso, String(hour).padStart(2, "0") + ":" + time[2]);
  }
  return result;
}
