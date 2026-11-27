import React, { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import toast from "react-hot-toast";
import { listPractices, toggleFavorite, exportPracticeDocx } from "../api/practices";
import { parseYardage } from "../utils/yardageParser";
import { computeSectionTimeSeconds } from "../utils/timeHelpers";
import { getConfig } from "../api/config";
import { getSeasons } from "../api/seasons";
import PracticePreview from "../components/PracticePreview";
import NotesEditor from "../components/NotesEditor";
import { downloadBlob } from "../utils/downloadBlob";
import { requestDriveToken, uploadDocxToDrive } from "../lib/googleDrive";
import ExportDropdownButton from "../components/ExportDropdownButton";
import "./PracticeLibrary.css";

export default function PracticeLibrary() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canEdit = can("editPractices");

  // Rosters come from the team's roster groups
  const [rosters, setRosters] = useState([]);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [practiceSchedule, setPracticeSchedule] = useState(null);

  // Seasons
  const [seasons, setSeasons] = useState([]);
  const [selectedSeason, setSelectedSeason] = useState("all");

  // UI state
  const [roster, setRoster] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);
  const [startTime, setStartTime] = useState("06:00");
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);

  // Load config and seasons once
  useEffect(() => {
    (async () => {
      try {
        const cfg = await getConfig(); // { rosters, defaultRoster, practiceSchedule, ... }
        const cfgRosters = Array.isArray(cfg?.rosters) ? cfg.rosters : [];
        const cfgDefault = cfg?.defaultRoster && cfgRosters.includes(cfg.defaultRoster)
          ? cfg.defaultRoster
          : cfgRosters[0] || "";

        setRosters(cfgRosters);
        setPracticeSchedule(cfg?.practiceSchedule || null);

        // initialize selected roster from config
        setRoster(cfgDefault);
      } catch (e) {
        console.error("Failed to load config", e);
        toast.error("Failed to load team roster groups");
      } finally {
        setConfigLoaded(true);
      }

      // Load seasons
      try {
        const seasonsData = await getSeasons();
        setSeasons(seasonsData?.seasons || []);
      } catch (e) {
        console.error("Failed to load seasons", e);
        setSeasons([]);
      }
    })();
  }, []);

  // When roster changes, optionally auto-fill start time from schedule (for today's weekday)
  useEffect(() => {
    if (!practiceSchedule || !roster) return;
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date().getDay()];
    const sched = practiceSchedule[roster]?.[day];
    if (sched && sched !== "OFF") setStartTime(sched);
  }, [roster, practiceSchedule]);

  async function refresh(p = 1) {
    setLoading(true);
    try {
      const params = { roster, q, page: p, limit: 10 }; // Show 10 practices per page
      if (selectedSeason && selectedSeason !== "all") {
        params.season = selectedSeason;
      }
      const res = await listPractices(params);

      // Filter by favorites on client side if checkbox is checked
      let filteredItems = res.items || [];
      if (showFavoritesOnly) {
        filteredItems = filteredItems.filter(item => item.isFavorite);
      }

      setRows(filteredItems);
      setTotal(showFavoritesOnly ? filteredItems.length : res.total || 0);
      setPage(res.page || 1);

      if (!selected && filteredItems?.length) setSelected(filteredItems[0]);
      if (selected && !filteredItems?.some(i => i._id === selected._id)) {
        setSelected(filteredItems[0] || null);
      }
    } finally {
      setLoading(false);
    }
  }

  // Reload on roster or season change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (roster) refresh(1); }, [roster, selectedSeason, showFavoritesOnly]);

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => refresh(1), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  // Navigate to Practice Builder with practice data
  function handleEdit() {
    if (!selected) return;
    // Pass practice data with edit mode
    navigate("/home/builder", {
      state: {
        mode: "edit",
        practice: selected
      }
    });
  }

  function handleUseTemplate() {
    if (!selected) return;
    // Pass practice data but with today's date
    const today = new Date().toISOString().split('T')[0];
    navigate("/home/builder", {
      state: {
        mode: "template",
        practice: { ...selected, date: today }
      }
    });
  }

  function buildExportPayload() {
    const sectionsForApi = (selected.sections || []).map(s => {
      if ((s.type || "").toLowerCase() === "group-split") {
        return {
          type: "group-split",
          title: s.name || s.title || "Group Split",
          groups: s.groups || [],
          longestTimeSeconds: s.longestTimeSeconds || 0,
        };
      }
      const text = s.content || s.text || "";
      const type = (s.type || "").toLowerCase();
      return {
        type: type === "break" ? "Break" : "swim",
        title: s.name || s.title || (type === "break" ? "Break" : "Section"),
        text,
        yardage: type !== "break" ? parseYardage(text) : 0,
        timeSeconds: computeSectionTimeSeconds({ type: type === "break" ? "break" : "swim", content: text }),
      };
    });

    const totalYardage = sectionsForApi.reduce((sum, s) => sum + (s.yardage || 0), 0);
    const totalTimeSeconds = sectionsForApi.reduce((sum, s) => {
      if (s.type === "group-split") return sum + (s.longestTimeSeconds || 0);
      return sum + (s.timeSeconds || 0);
    }, 0);

    const [yyyy, mm, dd] = (selected.date || "").split("-");
    const dateStr = yyyy ? `${mm}${dd}${yyyy}` : "";
    const rosterStr = (selected.roster || roster || "").replace(/[^a-zA-Z0-9]/g, "");
    const localFilename = ["Practice", dateStr, rosterStr].filter(Boolean).join(" ") + ".docx";

    return {
      payload: {
        title: selected.title || `Practice ${selected.date}`,
        date: selected.date,
        roster: selected.roster || roster,
        pool: selected.pool || "",
        startTime,
        sections: sectionsForApi,
        totals: { yardage: totalYardage, timeSeconds: totalTimeSeconds },
      },
      localFilename,
    };
  }

  async function driveExport(blob, filename) {
    try {
      const accessToken = await requestDriveToken();
      const result = await uploadDocxToDrive({ accessToken, blob, name: filename });
      toast.success(
        <span>
          Saved to Google Drive.{" "}
          <a href={result.webViewLink} target="_blank" rel="noopener noreferrer">
            Open
          </a>
        </span>
      );
    } catch (e) {
      if (e.cancelled) return;
      console.error(e);
      toast.error(e.message || "Google Drive upload failed.");
    }
  }

  async function handleExport(destination) {
    if (!selected) return;
    try {
      const { payload, localFilename } = buildExportPayload();
      const exportPayload = destination === "drive" ? { ...payload, format: "drive" } : payload;
      const { blob, filename } = await exportPracticeDocx(exportPayload, localFilename);
      if (destination === "drive") {
        await driveExport(blob, filename);
      } else {
        downloadBlob(blob, filename);
        toast.success("Export downloaded!");
      }
    } catch (e) {
      console.error(e);
      toast.error(e.message || "Failed to export");
    }
  }

  function handleNotesUpdate(updatedPractice) {
    // Update the selected practice when notes are saved
    setSelected(updatedPractice);

    // Update in the practice list
    setRows(prevRows =>
      prevRows.map(p => p._id === updatedPractice._id ? updatedPractice : p)
    );
  }

  async function handleToggleFavorite(e, practiceId) {
    e.stopPropagation();
    try {
      const result = await toggleFavorite(practiceId);

      // Update the selected practice
      if (selected && selected._id === practiceId) {
        setSelected({ ...selected, isFavorite: result.isFavorite });
      }

      // Update in the practice list
      setRows(prevRows =>
        prevRows.map(p =>
          p._id === practiceId ? { ...p, isFavorite: result.isFavorite } : p
        )
      );

      toast.success(result.isFavorite ? "Added to favorites" : "Removed from favorites");
    } catch (error) {
      console.error("Error toggling favorite:", error);
      toast.error("Failed to update favorite");
    }
  }

  return (
    <div className="practice-library-page">
      {/* Roster Sidebar */}
      <aside className="roster-sidebar">
        <div className="roster-sidebar-header">Rosters</div>
        <ul className="roster-list">
          {rosters.map((r) => (
            <li key={r}>
              <button
                className={`roster-btn ${roster === r ? 'active' : ''}`}
                onClick={() => { setRoster(r); setSelected(null); }}
              >
                {r}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* Practice List Sidebar (shows when roster selected) */}
      {roster && (
        <div className="practice-list-sidebar">
          <div className="practice-list-header">
            <div className="practice-list-filters-title">Filters</div>
            <div className="practice-list-filter">
              <label>Season:</label>
              <select
                value={selectedSeason}
                onChange={(e) => setSelectedSeason(e.target.value)}
              >
                <option value="all">All Seasons</option>
                {seasons.map((s) => (
                  <option key={s.id || s.title} value={s.title}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="practice-list-filter">
              <label>Search:</label>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="keyword..."
              />
            </div>
            <div className="practice-list-filter">
              <label>
                <input
                  type="checkbox"
                  checked={showFavoritesOnly}
                  onChange={(e) => {
                    setShowFavoritesOnly(e.target.checked);
                    setPage(1);
                  }}
                />
                <span>Favorites Only</span>
              </label>
            </div>
          </div>

          <div className="practice-list-content">
            {loading && <div className="practice-list-loading">Loading...</div>}
            {!loading && rows.length === 0 && <div className="practice-list-empty">No practices found</div>}
            {!loading && rows.map((p) => (
              <div
                key={p._id}
                className={`practice-card ${selected?._id === p._id ? 'active' : ''}`}
                onClick={() => setSelected(p)}
              >
                <div className="practice-card-header">
                  <div className="practice-card-title">
                    {p.title || `Practice ${p.date}`}
                  </div>
                  <button
                    className={`practice-card-favorite ${p.isFavorite ? 'active' : ''}`}
                    onClick={(e) => handleToggleFavorite(e, p._id)}
                    title={p.isFavorite ? "Remove from favorites" : "Add to favorites"}
                  >
                    {p.isFavorite ? '★' : '☆'}
                  </button>
                </div>
                <div className="practice-card-meta">
                  <span>{p.date}</span>
                  {p.season && (
                    <>
                      <span>•</span>
                      <span className="practice-card-season">{p.season}</span>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Pagination Footer */}
          {!loading && total > 0 && (
            <div className="practice-list-footer">
              <button
                className="pagination-btn"
                onClick={() => refresh(page - 1)}
                disabled={page <= 1}
              >
                ← Prev
              </button>
              <div className="pagination-info">
                <div>Page {page}</div>
                <div>{total} total</div>
              </div>
              <button
                className="pagination-btn"
                onClick={() => refresh(page + 1)}
                disabled={page * 10 >= total}
              >
                Next →
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <div className="practice-main-content">
        {/* Practice Preview (Main Focus) */}
        <div className="practice-preview-area">
          {selected && (
            <div className="practice-actions">
              {canEdit && (
                <>
                  <button className="btn-edit" onClick={handleEdit}>
                    ✏️ Edit
                  </button>
                  <button className="btn-template" onClick={handleUseTemplate}>
                    📋 Use Template
                  </button>
                </>
              )}
              <ExportDropdownButton
                label="Export"
                icon="⬇️"
                onDocx={() => handleExport("docx")}
                onDrive={() => handleExport("drive")}
                driveAvailable={!!process.env.REACT_APP_GOOGLE_CLIENT_ID}
                storageKey="libraryExportDest"
              />
            </div>
          )}
          <div className="practice-preview-card">
            {selected ? (
              <>
                <PracticePreview practice={selected} startTime={startTime} />
                <NotesEditor practice={selected} onUpdate={handleNotesUpdate} readOnly={!canEdit} />
              </>
            ) : rows.length === 0 && !loading && roster ? (
              <div className="practice-empty-state">
                <div className="practice-empty-icon">📋</div>
                <div className="practice-empty-title">No practices found</div>
                <div className="practice-empty-text">Try adjusting your filters or search query</div>
              </div>
            ) : configLoaded && rosters.length === 0 ? (
              <div className="practice-empty-state">
                <div className="practice-empty-icon">👥</div>
                <div className="practice-empty-title">No roster groups yet</div>
                <div className="practice-empty-text">
                  {can("manageTeam")
                    ? <Link to="/home/config/rosters">Set up your team's roster groups</Link>
                    : "Your head coach hasn't added roster groups yet."}
                </div>
              </div>
            ) : !roster ? (
              <div className="practice-empty-state">
                <div className="practice-empty-icon">👈</div>
                <div className="practice-empty-title">Select a roster to begin</div>
              </div>
            ) : (
              <div className="practice-empty-state">
                <div className="practice-empty-icon">👈</div>
                <div className="practice-empty-title">Select a practice to view</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
