// ─── js/admin.js ─────────────────────────────────────────────────────────────
// Extracted admin logic. Pure functions and async API calls live here.
// DOM wiring and one-time init remain in admin.html.
// Depends on js/utils.js being loaded first (window.Utils in browser,
// require('./utils') in Jest).

(function (exports) {
  // Resolve Utils — browser (window.Utils) or Node (require)
  const Utils = (typeof window !== 'undefined' && window.Utils) ||
    (typeof require !== 'undefined' && require('./utils'));

  // ─── Constants ───────────────────────────────────────────────────────────────
  const TZ_LIST = [
    'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles', 'America/Denver',
    'America/Chicago', 'America/New_York', 'America/Sao_Paulo', 'Atlantic/Azores',
    'Europe/London', 'Europe/Paris', 'Europe/Helsinki', 'Europe/Moscow',
    'Asia/Dubai', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Bangkok', 'Asia/Singapore',
    'Asia/Tokyo', 'Asia/Seoul', 'Australia/Sydney', 'Pacific/Auckland',
  ];

  const GH_STORAGE_KEYS         = ['gh_username', 'gh_repo', 'gh_branch', 'gh_token'];
  const CLOUDINARY_STORAGE_KEYS = ['cloudinary_name', 'cloudinary_preset'];
  const PENDING_KEY             = 'journal_pending';
  const LOCAL_DATA_KEYS         = ['journal_posts', 'journal_config', PENDING_KEY, ...GH_STORAGE_KEYS, ...CLOUDINARY_STORAGE_KEYS];

  // ─── State helpers ────────────────────────────────────────────────────────────
  const DEFAULT_CONFIG = {
    title: 'Journal', tagline: '', author: '', timezone: '',
  };

  function loadState(storage) {
    const s = storage || localStorage;
    let posts = [];
    let config = { ...DEFAULT_CONFIG };
    const rawPosts  = s.getItem('journal_posts');
    const rawConfig = s.getItem('journal_config');
    if (rawPosts)  posts  = JSON.parse(rawPosts);
    if (rawConfig) config = { ...config, ...JSON.parse(rawConfig) };
    return { posts, config };
  }

  function saveState(posts, config, storage) {
    const s = storage || localStorage;
    s.setItem('journal_posts',  JSON.stringify(posts));
    s.setItem('journal_config', JSON.stringify(config));
  }

  // ─── Pending changes ─────────────────────────────────────────────────────────
  // Changes not yet committed to GitHub, keyed by post id:
  //   { type: 'upsert', post, isNew, originalDate } or { type: 'delete' }
  // They are stored apart from journal_posts so that a re-sync, which replaces
  // local posts with GitHub's copy, can reapply them.
  function loadPending(storage) {
    const raw = (storage || localStorage).getItem(PENDING_KEY);
    return raw ? JSON.parse(raw) : {};
  }

  function savePending(pending, storage) {
    (storage || localStorage).setItem(PENDING_KEY, JSON.stringify(pending));
  }

  function queueUpsert(pending, post, isNew) {
    const prev = pending[post.id];
    const created = isNew || !!(prev && prev.isNew);
    const entry = { type: 'upsert', post, isNew: created };
    if (created) entry.originalDate = (prev && prev.originalDate) || post.date;
    return { ...pending, [post.id]: entry };
  }

  function queueDelete(pending, id) {
    const next = { ...pending };
    // A post that was never published just leaves the queue.
    if (next[id] && next[id].isNew) delete next[id];
    else next[id] = { type: 'delete' };
    return next;
  }

  // Lay the pending changes over GitHub's posts. A new post whose id has been
  // taken by a different post in the meantime (published from another device)
  // is given the next free id.
  function rebase(remotePosts, pending) {
    let posts = remotePosts;
    const rebased = {};
    const idMap = {};
    for (const [key, entry] of Object.entries(pending)) {
      const id = Number(key);
      if (entry.type === 'delete') {
        posts = posts.filter(p => p.id !== id);
        rebased[id] = entry;
        continue;
      }
      let post = entry.post;
      const clash = entry.isNew && posts.find(p => p.id === id);
      if (clash && clash.date !== entry.originalDate && clash.date !== post.date) {
        const taken = Object.keys(pending).map(k => ({ id: Number(k) }));
        post = { ...post, id: Utils.nextPostId([...posts, ...taken]) };
        idMap[id] = post.id;
      }
      posts = applyPost(post, posts);
      rebased[post.id] = { ...entry, post };
    }
    return { posts, pending: rebased, idMap };
  }

  // After a publish, drop what was sent and keep anything queued while the
  // request was in flight.
  function settlePending(current, sent, idMap) {
    const remaining = {};
    for (const [key, entry] of Object.entries(current)) {
      const id = idMap[key] || Number(key);
      if (JSON.stringify(sent[key]) === JSON.stringify(entry)) continue;
      remaining[id] = entry.type === 'upsert'
        ? { ...entry, isNew: entry.isNew && !sent[key], post: { ...entry.post, id } }
        : entry;
    }
    // A new post that was deleted while it was being published now exists on GitHub.
    for (const [key, entry] of Object.entries(sent)) {
      if (entry.isNew && !current[key]) remaining[idMap[key] || Number(key)] = { type: 'delete' };
    }
    return remaining;
  }

  // ─── GitHub config ────────────────────────────────────────────────────────────
  function getGHConfig(storage) {
    const s = storage || localStorage;
    return {
      username: s.getItem('gh_username') || '',
      repo:     s.getItem('gh_repo')     || '',
      branch:   s.getItem('gh_branch')   || 'main',
      token:    s.getItem('gh_token')    || '',
    };
  }

  function saveGHConfig(ghConfig, storage) {
    const s = storage || localStorage;
    s.setItem('gh_username', ghConfig.username);
    s.setItem('gh_repo',     ghConfig.repo);
    s.setItem('gh_branch',   ghConfig.branch || 'main');
    s.setItem('gh_token',    ghConfig.token);
  }

  function clearGHToken(storage) {
    (storage || localStorage).removeItem('gh_token');
  }

  function clearAllLocalData(storage) {
    const s = storage || localStorage;
    LOCAL_DATA_KEYS.forEach(k => s.removeItem(k));
  }

  // ─── Cloudinary config (localStorage only — never committed to repo) ──────────
  function getCloudinaryConfig(storage) {
    const s = storage || localStorage;
    return {
      cloudName:    s.getItem('cloudinary_name')   || '',
      uploadPreset: s.getItem('cloudinary_preset') || '',
    };
  }

  function saveCloudinaryConfig(cloudinaryConfig, storage) {
    const s = storage || localStorage;
    s.setItem('cloudinary_name',   cloudinaryConfig.cloudName   || '');
    s.setItem('cloudinary_preset', cloudinaryConfig.uploadPreset || '');
  }

  // ─── Post assembly ────────────────────────────────────────────────────────────
  // Build a post object from field values. Returns { id, date, body, tags, emojis, image, imageCaption }.
  function buildPost(fields, posts, config) {
    const tags = parseTags(fields.tagsRaw);
    const emojis = [fields.emoji1, fields.emoji2].filter(Boolean);
    const caption = fields.caption || null;

    let postDate;
    if (fields.editingId) {
      postDate = fields.datetimeLocal
        ? Utils.localInputToIso(fields.datetimeLocal, config)
        : (posts.find(p => p.id === fields.editingId)?.date || new Date().toISOString());
    } else {
      postDate = new Date().toISOString();
    }

    return {
      id:           fields.editingId || Utils.nextPostId(posts),
      date:         postDate,
      body:         fields.body,
      tags,
      emojis,
      image:        fields.imageUrl || null,
      imageCaption: caption,
    };
  }

  // Apply a built post to the posts array: updates existing or prepends new.
  function applyPost(post, posts) {
    if (posts.some(p => p.id === post.id)) {
      return posts.map(p => p.id === post.id ? { ...p, ...post } : p);
    }
    return [post, ...posts];
  }

  function parseTags(raw) {
    return (raw || '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean);
  }

  // ─── Post list rendering ──────────────────────────────────────────────────────
  function renderPostItem(post, config, isPending) {
    const date     = Utils.formatPostDate(post.date, config);
    const tags     = (post.tags   || []).map(t => `<span class="post-tag-badge">${t}</span>`).join('');
    const emojiStr = (post.emojis || []).join('');
    const bodyHtml = typeof marked !== 'undefined'
      ? marked.parse(post.body || '')
      : Utils.postPreview(post.body);
    return `
      <div class="post-item" data-post-id="${post.id}">
        <div>
          <div class="post-item-date">${date}${post.image ? ' · 📷' : ''}${emojiStr ? ' · ' + emojiStr : ''}${isPending ? ' · <span class="pending-mark">pending</span>' : ''}</div>
          <div class="post-item-body">${bodyHtml}</div>
          <div class="post-item-tags">${tags}</div>
        </div>
        <div class="post-item-actions">
          <button class="btn-ghost" onclick="editTags(${JSON.stringify(post.id)})">tags</button>
          <button class="btn-ghost" onclick="editPost(${JSON.stringify(post.id)})">edit</button>
          <button class="btn-danger" onclick="deletePost(${JSON.stringify(post.id)})">del</button>
        </div>
      </div>`;
  }

  function renderPostsList(posts, config, pending) {
    if (!posts.length) {
      return '<div style="font-family:var(--mono);font-size:0.8rem;color:var(--muted);padding:2rem 0;">no posts yet.</div>';
    }
    return posts.map(p => renderPostItem(p, config, !!(pending && pending[p.id]))).join('');
  }

  // ─── Timezone select ──────────────────────────────────────────────────────────
  // Returns an array of timezone option objects: [{ value, label, selected }]
  function buildTimezoneOptions(currentTz, configTz) {
    const current = currentTz || (typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');
    const all = TZ_LIST.includes(current) ? TZ_LIST : [current, ...TZ_LIST];
    const selected = configTz || current;
    return all.map(tz => ({
      value:    tz,
      label:    tz.replace(/_/g, ' '),
      selected: tz === selected,
    }));
  }

  // ─── GitHub API ───────────────────────────────────────────────────────────────
  async function fetchGitHubRepo(ghConfig, fetchFn) {
    const fn = fetchFn || fetch;
    const res = await fn(
      `https://api.github.com/repos/${ghConfig.username}/${ghConfig.repo}`,
      { headers: { 'Authorization': `Bearer ${ghConfig.token}`, 'Accept': 'application/vnd.github+json' } }
    );
    if (!res.ok) {
      const err = await res.json();
      throw new Error(`${res.status}: ${err.message}`);
    }
    return res.json();
  }

  async function commitFileToGitHub(filename, content, ghConfig, fetchFn) {
    const fn = fetchFn || fetch;
    const apiBase = `https://api.github.com/repos/${ghConfig.username}/${ghConfig.repo}/contents/${filename}`;
    const headers = {
      'Authorization': `Bearer ${ghConfig.token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
    };
    let sha = null;
    try {
      // no-store: GitHub lets browsers cache reads for 60s, and a stale sha is rejected
      const existing = await fn(`${apiBase}?ref=${ghConfig.branch}`, { headers, cache: 'no-store' });
      if (existing.ok) sha = (await existing.json()).sha;
    } catch (_) { /* file may not exist yet */ }

    const body = Utils.buildCommitPayload(content, sha, ghConfig.branch);
    const res = await fn(apiBase, { method: 'PUT', headers, body: JSON.stringify(body) });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  }

  // ─── Cloudinary upload ────────────────────────────────────────────────────────
  async function uploadToCloudinary(file, cloudinaryConfig, fetchFn) {
    const fn = fetchFn || fetch;
    if (!Utils.isCloudinaryConfigured({ cloudinary: cloudinaryConfig })) {
      throw new Error('Cloudinary not configured — add cloud name and upload preset in Settings');
    }
    const { cloudName, uploadPreset } = cloudinaryConfig;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    const res = await fn(Utils.cloudinaryUploadUrl(cloudName), { method: 'POST', body: formData });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error?.message || `Cloudinary error ${res.status}`);
    }
    const data = await res.json();
    return data.secure_url;
  }

  // ─── GitHub source-of-truth fetch ────────────────────────────────────────────
  // Fetches a JSON file from the repo contents API. Returns { data, sha }.
  async function fetchFileFromGitHub(filename, ghConfig, fetchFn) {
    const fn = fetchFn || fetch;
    const url = `https://api.github.com/repos/${ghConfig.username}/${ghConfig.repo}/contents/${filename}?ref=${ghConfig.branch}`;
    const res = await fn(url, {
      headers: {
        'Authorization': `Bearer ${ghConfig.token}`,
        'Accept': 'application/vnd.github+json',
      },
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = await res.json();
      const error = new Error(`${res.status}: ${err.message}`);
      error.status = res.status;
      throw error;
    }
    const data = await res.json();
    const decoded = decodeURIComponent(escape(atob(data.content.replace(/\n/g, ''))));
    return { data: JSON.parse(decoded), sha: data.sha };
  }

  async function fetchJsonFromGitHub(filename, ghConfig, fetchFn) {
    return (await fetchFileFromGitHub(filename, ghConfig, fetchFn)).data;
  }

  async function fetchPostsFromGitHub(ghConfig, fetchFn) {
    const data = await fetchJsonFromGitHub('posts.json', ghConfig, fetchFn);
    return data.posts || [];
  }

  async function fetchConfigFromGitHub(ghConfig, fetchFn) {
    const data = await fetchJsonFromGitHub('config.json', ghConfig, fetchFn);
    const { cloudinary, ...rest } = data; // never pull cloudinary from remote
    return { ...DEFAULT_CONFIG, ...rest };
  }

  // ─── Publishing ──────────────────────────────────────────────────────────────
  // Commit every pending change to posts.json as one commit. The changes are
  // applied to a fresh copy from GitHub and written back against that copy's
  // sha, so posts published elsewhere are never overwritten. localPosts is only
  // used when the repo has no posts.json yet.
  async function publishPending(ghConfig, pending, localPosts, fetchFn) {
    const fn = fetchFn || fetch;
    const url = `https://api.github.com/repos/${ghConfig.username}/${ghConfig.repo}/contents/posts.json`;
    const headers = {
      'Authorization': `Bearer ${ghConfig.token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
    };
    for (let attempt = 1; ; attempt++) {
      let base = localPosts;
      let sha = null;
      try {
        const file = await fetchFileFromGitHub('posts.json', ghConfig, fn);
        base = file.data.posts || [];
        sha = file.sha;
      } catch (e) {
        if (e.status !== 404) throw e;
      }
      const result = rebase(base, pending);
      const content = JSON.stringify({ posts: result.posts }, null, 2);
      const body = Utils.buildCommitPayload(content, sha, ghConfig.branch);
      const res = await fn(url, { method: 'PUT', headers, body: JSON.stringify(body) });
      if (res.ok) return result;
      const err = await res.json();
      // 409: the file changed between our read and write, so read it again
      if (res.status !== 409 || attempt >= 3) throw new Error(err.message || `HTTP ${res.status}`);
    }
  }

  // ─── Workflow dispatch ────────────────────────────────────────────────────────
  // Triggers a workflow_dispatch event on the deploy workflow, forcing a full
  // Pages deployment and CDN cache invalidation after a post commit.
  async function triggerWorkflowDispatch(ghConfig, workflowFile, fetchFn) {
    const fn = fetchFn || fetch;
    const url = `https://api.github.com/repos/${ghConfig.username}/${ghConfig.repo}/actions/workflows/${workflowFile || 'deploy.yml'}/dispatches`;
    const res = await fn(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${ghConfig.token}`,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: ghConfig.branch || 'main' }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    // 204 No Content on success
  }

  // ─── Export helpers ───────────────────────────────────────────────────────────
  // Returns a data-URL blob string — callers create the <a> and click it.
  function buildDownloadHref(text, type) {
    return URL.createObjectURL(new Blob([text], { type }));
  }

  // ─── Public API ───────────────────────────────────────────────────────────────
  const publicAPI = {
    // constants
    TZ_LIST,
    GH_STORAGE_KEYS,
    CLOUDINARY_STORAGE_KEYS,
    LOCAL_DATA_KEYS,
    DEFAULT_CONFIG,
    // state
    loadState,
    saveState,
    // GH config
    getGHConfig,
    saveGHConfig,
    clearGHToken,
    clearAllLocalData,
    // cloudinary config
    getCloudinaryConfig,
    saveCloudinaryConfig,
    // posts
    buildPost,
    applyPost,
    parseTags,
    // pending changes
    loadPending,
    savePending,
    queueUpsert,
    queueDelete,
    rebase,
    settlePending,
    publishPending,
    renderPostItem,
    renderPostsList,
    // UI helpers
    buildTimezoneOptions,
    buildDownloadHref,
    // API
    fetchGitHubRepo,
    fetchPostsFromGitHub,
    fetchConfigFromGitHub,
    commitFileToGitHub,
    triggerWorkflowDispatch,
    uploadToCloudinary,
  };

  if (typeof window !== 'undefined') window.AdminModule = publicAPI;
  if (typeof module !== 'undefined' && module.exports) module.exports = publicAPI;

})(typeof exports !== 'undefined' ? exports : {});