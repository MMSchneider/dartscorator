/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/** Browse local X01 captures on demand and submit one revision-checked review at a time. */
(() => {
  const get = name => document.getElementById("v3-" + name);
  const panel = get("images");
  const gallery = get("gallery");
  const review = get("review");
  const filter = get("filter");
  const status = get("gallery-status");
  const dialog = get("photo-dialog");
  const warning = get("photo-warning");
  const eligible = get("eligible");
  const remove = get("delete");
  const endpoint = "/vision3/api/v1/captures";
  let page = 0;
  let selection;
  let request = 0;
  let saving = false;

  /** Fetch only from the same-origin worker and surface conflicts or disabled services. */
  async function json(url, method = "GET", data) {
    const response = await fetch(url, {method, cache: "no-store", signal: AbortSignal.timeout(10000),
      headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || "The gallery is unavailable.");
    return result;
  }

  const imageURL = item => endpoint + "/image?id=" + encodeURIComponent(item.id);
  const title = item => item.labels[0] === "EMPTY_BOARD" ? "Empty board" : item.labels.join(" · ");
  const date = item => new Date(item.captured * 1000).toLocaleString();
  const state = item => !item.compatible ? "Different detector version" : item.reason ||
    (item.split === "validation" ? "Validation" : item.trained ? "Used for training" : "Ready for training");

  /** Enlarge the original only on request. Corrections and conflicts remain controlled by X01. */
  function inspect(item) {
    selection = item;
    delete remove.dataset.confirm;
    get("photo-title").textContent = title(item);
    get("photo-detail").textContent = date(item) + " · " + state(item);
    get("photo").src = imageURL(item);
    eligible.hidden = !item.compatible || ["conflict", "cancelled"].includes(item.reason);
    eligible.textContent = item.reason ? (item.split === "validation" ? "Use for validation" : "Use for training") :
      "Exclude from learning";
    warning.textContent = eligible.hidden ? "This image cannot be approved with the current labels or detector." :
      item.reason ? "Check that the image matches the label before approving it." : "";
    remove.textContent = "Delete image";
    dialog.showModal();
  }

  /** Render only the current page. Ignore stale requests after filter changes. */
  async function refresh() {
    const token = ++request;
    status.textContent = "Loading captures…";
    try {
      const result = await json(endpoint + "?" + new URLSearchParams({page, group: filter.value}));
      if (token !== request) return;
      page = result.page;
      review.checked = result.review;
      review.disabled = false;
      gallery.replaceChildren(...result.items.map(item => {
        const card = document.createElement("button");
        card.type = "button";
        const photo = document.createElement("img");
        photo.alt = "";
        photo.loading = "lazy";
        photo.src = imageURL(item) + "&size=thumb";
        const scores = document.createElement("strong");
        scores.textContent = title(item);
        const label = document.createElement("span");
        label.textContent = state(item);
        label.className = item.reason || !item.compatible ? "held" : "";
        const time = document.createElement("small");
        time.textContent = date(item);
        card.append(photo, scores, label, time);
        card.onclick = () => inspect(item);
        return card;
      }));
      status.textContent = result.total ? result.total + (result.total === 1 ? " image" : " images") +
        " · Select an image to review it." : filter.value === "all" ?
        "No images yet. Enable Save visit images in Local learning and play X01." : "No images match this filter.";
      get("pages").hidden = result.total <= 12;
      get("prev").disabled = page === 0;
      get("next").disabled = (page + 1) * 12 >= result.total;
      get("page").textContent = "Page " + (page + 1) + " of " + Math.ceil(result.total / 12);
    } catch (error) {
      if (token !== request) return;
      gallery.replaceChildren();
      get("pages").hidden = review.disabled = true;
      status.textContent = error.message;
    }
  }

  /** Apply one disposition and refresh counts. Deletion always requires a second click. */
  async function save(action) {
    if (saving) return;
    saving = true;
    remove.disabled = eligible.disabled = get("close").disabled = true;
    try {
      await json(endpoint, "POST", {id: selection.id, revision: selection.revision, action});
      dialog.close();
      await refresh();
    } catch (error) {
      warning.textContent = error.message;
    } finally {
      saving = false;
      remove.disabled = eligible.disabled = get("close").disabled = false;
    }
  }

  review.onchange = async () => {
    review.disabled = true;
    try {
      await json("/vision3/api/learning", "PUT", {review: review.checked});
      status.textContent = review.checked ? "New images will wait for approval." :
        "New eligible images will be used automatically. Existing decisions are unchanged.";
    } catch (error) {
      review.checked = !review.checked;
      status.textContent = error.message;
    } finally {
      review.disabled = false;
    }
  };
  eligible.onclick = () => save(selection.reason ? "approve" : "exclude");
  remove.onclick = () => {
    if (remove.dataset.confirm === "yes") return save("delete");
    remove.dataset.confirm = "yes";
    warning.textContent = "Permanently delete this image and its learning sample? This cannot be undone. Match scores are unchanged.";
    remove.textContent = "Confirm deletion";
  };
  dialog.oncancel = event => { if (saving) event.preventDefault(); };
  dialog.onclose = () => {
    delete remove.dataset.confirm;
    get("photo").removeAttribute("src");
  };
  get("close").onclick = () => dialog.close();
  filter.onchange = () => { page = 0; refresh(); };
  get("reload").onclick = refresh;
  get("prev").onclick = () => { page = Math.max(0, page - 1); refresh(); };
  get("next").onclick = () => { page++; refresh(); };
  panel.addEventListener("v3-show", refresh);
})();
