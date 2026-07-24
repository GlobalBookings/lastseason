(() => {
  const planKeys = {
    squad: "lastseason-fantasy-squad",
    watchlist: "lastseason-fantasy-watchlist",
    names: "lastseason-fantasy-saved-names",
    chips: "lastseason-fantasy-chips",
    transfers: "lastseason-fantasy-transfers",
    checklist: "lastseason-fantasy-checklist",
    preferences: "lastseason-fantasy-preferences",
  };
  const updatedKey = "lastseason-fantasy-plan-updated";
  const rawSetItem = Storage.prototype.setItem;
  let account = { signedIn: false, tier: "free" };
  let syncTimer = 0;
  let applyingRemote = false;

  const read = (key, fallback) => {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch {
      return fallback;
    }
  };

  const localPlan = () => {
    const squad = read(planKeys.squad, null);
    const updatedAt = Math.max(
      Number(localStorage.getItem(updatedKey) || 0),
      Number(squad?.updatedAt || 0),
    );
    return {
      squad,
      watchlist: read(planKeys.watchlist, []),
      names: read(planKeys.names, []),
      chips: read(planKeys.chips, []),
      transfers: read(planKeys.transfers, []),
      checklist: read(planKeys.checklist, []),
      preferences: read(planKeys.preferences, {}),
      updatedAt,
    };
  };

  const setAccountLabels = () => {
    document.querySelectorAll("[data-fantasy-account-label]").forEach((element) => {
      element.textContent = account.signedIn
        ? account.account?.tier === "pro" ? "Pro plan" : "My account"
        : "Sign in";
    });
    document.documentElement.dataset.fantasyTier = account.account?.tier || "free";
  };

  const emit = (name, detail) => {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  };

  const sync = async () => {
    if (!account.signedIn) return { saved: false, reason: "signed-out" };
    window.clearTimeout(syncTimer);
    try {
      const response = await fetch("/api/fantasy-plan", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(localPlan()),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Plan sync failed");
      window.lsTrack?.("fantasy_plan_sync", {
        plan_has_squad: Boolean(localPlan().squad),
        account_tier: account.account?.tier || "free",
      });
      emit("ls:plan-saved", result);
      return result;
    } catch (error) {
      emit("ls:plan-error", { message: error.message || "Plan sync failed" });
      return { saved: false, error: error.message };
    }
  };

  const scheduleSync = () => {
    if (!account.signedIn || applyingRemote) return;
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(sync, 900);
  };

  Storage.prototype.setItem = function setItem(key, value) {
    rawSetItem.call(this, key, value);
    if (this === localStorage && Object.values(planKeys).includes(String(key)) && !applyingRemote) {
      rawSetItem.call(localStorage, updatedKey, String(Date.now()));
      scheduleSync();
      emit("ls:plan-local-change", { key });
    }
  };

  const applyRemotePlan = (plan) => {
    if (!plan) return;
    applyingRemote = true;
    try {
      for (const [field, key] of Object.entries(planKeys)) {
        if (Object.prototype.hasOwnProperty.call(plan, field)) {
          rawSetItem.call(localStorage, key, JSON.stringify(plan[field]));
        }
      }
      rawSetItem.call(localStorage, updatedKey, String(Number(plan.updatedAt || Date.now())));
    } finally {
      applyingRemote = false;
    }
    emit("ls:plan-ready", { plan, source: "account" });
  };

  const loadAccountPlan = async () => {
    if (!account.signedIn) return;
    try {
      const response = await fetch("/api/fantasy-plan", { headers: { accept: "application/json" } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load plan");
      const local = localPlan();
      const remote = result.plan;
      const localHasData = Boolean(local.squad || local.watchlist.length || local.names.length);
      if (!remote && localHasData) {
        await sync();
      } else if (remote && Number(remote.updatedAt || 0) > Number(local.updatedAt || 0)) {
        applyRemotePlan(remote);
      } else if (localHasData && Number(local.updatedAt || 0) > Number(remote?.updatedAt || 0)) {
        await sync();
      } else if (remote) {
        emit("ls:plan-ready", { plan: remote, source: "account" });
      }
    } catch (error) {
      emit("ls:plan-error", { message: error.message || "Could not load account plan" });
    }
  };

  const ready = (async () => {
    try {
      const response = await fetch("/api/fantasy-account", { headers: { accept: "application/json" } });
      account = await response.json();
    } catch {
      account = { signedIn: false, tier: "free" };
    }
    setAccountLabels();
    emit("ls:account-ready", account);
    await loadAccountPlan();
    return account;
  })();

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") scheduleSync();
  });

  window.LastSeasonFantasy = {
    ready,
    getAccount: () => account,
    getPlan: localPlan,
    sync,
    refresh: async () => {
      const response = await fetch("/api/fantasy-account", { headers: { accept: "application/json" } });
      account = await response.json();
      setAccountLabels();
      emit("ls:account-ready", account);
      return account;
    },
  };
})();
