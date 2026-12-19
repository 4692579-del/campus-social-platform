const users = require('./user');
const square = require('./square');
const media = require('./post-images');
const drafts = require('./post-drafts');
const { CYCLE, REFILL } = require('../utils/cui-refresh-drawing');

const listeners = new Set();
const publishedListeners = new Set();

let currentJob = null;
let state = {
  visible: false,
  closing: false,
  status: 'idle', // idle | running | refilling | done | error
  label: '',
  percent: 0,
  error: '',
  canRetry: false,
  startedAt: 0,
  sessionVersion: -1,
};
let trickleTimer = null;
let cycleTimer = null;
let refillTimer = null;
let hideTimer = null;
let closeTimer = null;

function emit() {
  const snap = { ...state };
  for (const fn of listeners) {
    try { fn(snap); } catch (_) {}
  }
}

function notifyPublished(detail) {
  for (const fn of publishedListeners) {
    try { fn(detail); } catch (_) {}
  }
}

function clearTimers() {
  clearInterval(trickleTimer);
  clearTimeout(cycleTimer);
  clearTimeout(refillTimer);
  clearTimeout(hideTimer);
  clearTimeout(closeTimer);
  trickleTimer = null;
  cycleTimer = null;
  refillTimer = null;
  hideTimer = null;
  closeTimer = null;
}

function finishWithRefill(jobId, sessionVersion, doneLabel, publishDetail, onSaved) {
  const elapsed = Math.max(0, Date.now() - (state.startedAt || 0));
  const fullCycles = Math.max(1, Math.ceil(elapsed / CYCLE));
  const waitCycle = Math.max(0, fullCycles * CYCLE - elapsed);

  const startRefill = () => {
    if (!currentJob || currentJob.id !== jobId || users.getSessionVersion() !== sessionVersion) return;
    clearInterval(trickleTimer);
    trickleTimer = null;
    setState({
      status: 'refilling',
      percent: 100,
      error: '',
      canRetry: false,
    });
    refillTimer = setTimeout(() => {
      refillTimer = null;
      if (!currentJob || currentJob.id !== jobId || users.getSessionVersion() !== sessionVersion) return;
      setState({
        status: 'done',
        label: doneLabel,
        percent: 100,
        error: '',
        canRetry: false,
      });
      notifyPublished(publishDetail);
      onSaved?.();
      hideTimer = setTimeout(() => {
        if (currentJob && currentJob.id === jobId) dismiss(false);
      }, 1100);
    }, REFILL);
  };

  if (waitCycle > 0) {
    cycleTimer = setTimeout(() => {
      cycleTimer = null;
      startRefill();
    }, waitCycle);
  } else {
    startRefill();
  }
}

function setState(patch) {
  state = { ...state, ...patch };
  emit();
}

function dismiss(immediate = false) {
  clearTimers();
  if (!state.visible) return;
  if (immediate) {
    currentJob = null;
    setState({ visible: false, closing: false, status: 'idle', percent: 0, error: '', canRetry: false });
    return;
  }
  setState({ closing: true });
  closeTimer = setTimeout(() => {
    closeTimer = null;
    currentJob = null;
    setState({ visible: false, closing: false, status: 'idle', percent: 0, error: '', canRetry: false });
  }, 220);
}

function startTrickle(capRef, sessionVersion, jobId) {
  clearInterval(trickleTimer);
  trickleTimer = setInterval(() => {
    if (!currentJob || currentJob.id !== jobId || users.getSessionVersion() !== sessionVersion || state.status !== 'running') {
      clearInterval(trickleTimer);
      trickleTimer = null;
      return;
    }
    const cap = capRef.value;
    if (state.percent < cap) {
      const step = state.percent < 45 ? 3 : state.percent < 75 ? 2 : 1;
      setState({ percent: Math.min(cap, state.percent + step) });
    }
  }, 220);
}

async function uploadMediaList(images, knownUploads, sessionVersion, jobId, onProgress) {
  const list = Array.isArray(images) ? images : [];
  if (!list.length) return [];
  const mixed = list.some(item => item.type === 'mp4');
  const allFiles = [];
  list.forEach(item => {
    allFiles.push({ ...item, ownerKey: item.key, isPoster: false });
    if (item.type === 'mp4' && item.poster) {
      allFiles.push({ ...item.poster, ownerKey: item.key, isPoster: true });
    }
  });
  const resolved = allFiles.map(file => file.fileID || '');
  const toUpload = [];
  const uploadPositions = [];
  allFiles.forEach((file, pos) => {
    if (!file.fileID) {
      toUpload.push(file);
      uploadPositions.push(pos);
    }
  });
  const finalize = ids => ids.filter((_, idx) => !allFiles[idx].isPoster);
  if (!toUpload.length) return finalize(resolved);

  const uploaded = await media.uploadPostMedia(toUpload, (index, fileID) => {
    if (users.getSessionVersion() !== sessionVersion) return;
    knownUploads.add(fileID);
    const target = toUpload[index];
    const item = list.find(img => img.key === target.ownerKey);
    if (item) {
      if (target.isPoster && item.poster) item.poster.fileID = fileID;
      else if (!target.isPoster) item.fileID = fileID;
    }
  }, (done, total) => {
    if (currentJob && currentJob.id === jobId && users.getSessionVersion() === sessionVersion) {
      onProgress(done, total);
    }
  }, mixed);

  uploadPositions.forEach((pos, idx) => { resolved[pos] = uploaded[idx]; });
  return finalize(resolved);
}

async function runPostJob(job) {
  const { id, userId, sessionVersion, editingId, requestId, content, images, declaration, quotePostId, repostPostId, draftId, draftRevision, knownUploads, destination, poll } = job;
  const hasMedia = Array.isArray(images) && images.length > 0;
  const mixed = hasMedia && images.some(item => item.type === 'mp4');
  const capRef = { value: hasMedia ? 68 : 88 };
  const startedAt = Date.now();
  const publishLabel = editingId ? '正在保存修改' : repostPostId ? '正在转发动态' : '正在发布动态';
  const failureLabel = editingId ? '修改未确认，请重试' : repostPostId ? '转发未确认，请重试' : '发布未确认，请重试';

  clearTimers();
  setState({
    visible: true,
    closing: false,
    status: 'running',
    label: hasMedia && !editingId ? '正在上传素材' : publishLabel,
    percent: 10,
    error: '',
    canRetry: false,
    startedAt,
    sessionVersion,
  });
  startTrickle(capRef, sessionVersion, id);

  try {
    const fileIDs = hasMedia
      ? await uploadMediaList(images, knownUploads, sessionVersion, id, (done, total) => {
          const pct = Math.min(72, 12 + Math.round((done / Math.max(1, total)) * 60));
          if (pct > state.percent) setState({ percent: pct });
        })
      : [];
    if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;

    capRef.value = 94;
    setState({
      label: publishLabel,
      percent: Math.max(state.percent, hasMedia ? 74 : 42),
    });

    const attachments = mixed
      ? images.map((image, index) => ({
          fileID: fileIDs[index],
          type: image.type === 'mp4' ? 'video' : 'image',
          ...(image.poster?.fileID ? { poster: image.poster.fileID } : {}),
        }))
      : undefined;

    const savedPost = editingId
      ? await square.editPost(editingId, content, mixed ? [] : fileIDs, declaration, attachments, destination?.business)
      : await square.publish(content, requestId, mixed ? [] : fileIDs, declaration, quotePostId, attachments, repostPostId, destination, poll);
    if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;

    try { if (draftId) drafts.remove(userId, draftId, draftRevision, destination?.schoolId); } catch (_) { /* 本地清理失败不影响已完成的发布。 */ }
    if (knownUploads.size) Promise.resolve().then(() => {
      const uploads = drafts.unusedUploads(userId, knownUploads, destination?.schoolId);
      if (uploads.length) return media.discardUploads(uploads);
    }).catch(() => {});

    finishWithRefill(id, sessionVersion, editingId ? '修改已发布' : repostPostId ? '转发成功' : '发布成功', {
      type: 'post',
      published: true,
      edited: Boolean(editingId),
      postId: savedPost?._id || '',
      ...(repostPostId ? { reposted: true } : {}),
      ...(destination ? { scope: 'campus' } : {}),
    });
  } catch (error) {
    if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;
    clearTimers();
    setState({
      status: 'error',
      label: error?.message || failureLabel,
      error: error?.message || failureLabel,
      canRetry: !repostPostId || !['REPOST_UNAVAILABLE', 'INVALID_POST', 'REQUEST_CONFLICT'].includes(error?.code),
    });
  }
}

async function runProfileJob(job) {
  const { id, userId, sessionVersion, profile, tempAvatarPath, avatarExt, tempCoverPath, coverExt } = job;
  const hasUpload = Boolean(tempAvatarPath || tempCoverPath);
  const capRef = { value: hasUpload ? 66 : 88 };
  const startedAt = Date.now();

  clearTimers();
  setState({
    visible: true,
    closing: false,
    status: 'running',
    label: '正在保存资料',
    percent: 14,
    error: '',
    canRetry: false,
    startedAt,
    sessionVersion,
  });
  startTrickle(capRef, sessionVersion, id);

  try {
    const nextProfile = { ...profile };
    if (tempAvatarPath && !job.uploadedAvatarFileID) {
      const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${avatarExt || 'jpg'}`;
      const uploadRes = await wx.cloud.uploadFile({
        cloudPath: `avatars/${userId}/${filename}`,
        filePath: tempAvatarPath,
      });
      if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;
      job.uploadedAvatarFileID = uploadRes.fileID;
      nextProfile.avatarFileID = uploadRes.fileID;
      setState({ percent: Math.max(state.percent, tempCoverPath ? 46 : 70) });
    } else if (job.uploadedAvatarFileID) {
      nextProfile.avatarFileID = job.uploadedAvatarFileID;
    }

    if (tempCoverPath && !job.uploadedCoverFileID) {
      const filename = `cover-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${coverExt || 'jpg'}`;
      const uploadRes = await wx.cloud.uploadFile({
        cloudPath: `avatars/${userId}/${filename}`,
        filePath: tempCoverPath,
      });
      if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;
      job.uploadedCoverFileID = uploadRes.fileID;
      nextProfile.coverFileID = uploadRes.fileID;
      setState({ percent: Math.max(state.percent, 74) });
    } else if (job.uploadedCoverFileID) {
      nextProfile.coverFileID = job.uploadedCoverFileID;
    }

    capRef.value = 94;
    const updated = await users.updateProfile(nextProfile);
    if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;

    finishWithRefill(id, sessionVersion, '资料已保存', { type: 'profile', user: updated }, job.onSaved);
  } catch (error) {
    if (!currentJob || currentJob.id !== id || users.getSessionVersion() !== sessionVersion) return;
    clearTimers();
    setState({
      status: 'error',
      label: error?.message || '资料保存失败，请重试',
      error: error?.message || '资料保存失败，请重试',
      canRetry: true,
    });
    job.onSaveError?.(error);
  }
}

function publishing() {
  return currentJob?.sessionVersion === users.getSessionVersion() && ['running', 'refilling'].includes(state.status);
}

function isDraftPublishing(userId, draftId) {
  return currentJob?.userId === userId && currentJob.draftId === draftId && publishing();
}

function enqueuePostPublish(payload) {
  if (publishing()) return '';
  const job = {
    kind: 'post',
    id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...payload,
    images: (payload.images || []).map(item => ({
      ...item,
      ...(item.poster ? { poster: { ...item.poster } } : {}),
    })),
    knownUploads: new Set(payload.knownUploads || []),
  };
  currentJob = job;
  runPostJob(job);
  return job.id;
}

function enqueueProfileSave(payload) {
  if (publishing()) return '';
  const job = {
    kind: 'profile',
    id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...payload,
  };
  currentJob = job;
  runProfileJob(job);
  return job.id;
}

function retryCurrent() {
  if (!currentJob || state.status !== 'error' || !state.canRetry) return;
  if (users.getSessionVersion() !== currentJob.sessionVersion) {
    dismiss(true);
    return;
  }
  if (currentJob.draftId) {
    try {
      if (drafts.get(currentJob.userId, currentJob.draftId)?.revision !== currentJob.draftRevision) {
        setState({ label: '草稿已更改，请从草稿列表重新打开', error: '草稿已更改，请从草稿列表重新打开', canRetry: false });
        return;
      }
    } catch (_) {
      setState({ label: '草稿读取失败，请重试', error: '草稿读取失败，请重试' });
      return;
    }
  }
  if (currentJob.kind === 'post') runPostJob(currentJob);
  else if (currentJob.kind === 'profile') runProfileJob(currentJob);
}

function snapshot() {
  if (state.visible && state.sessionVersion !== users.getSessionVersion()) {
    dismiss(true);
  }
  return { ...state };
}

function subscribe(fn) {
  listeners.add(fn);
  fn(snapshot());
  return () => listeners.delete(fn);
}

function onPublished(fn) {
  publishedListeners.add(fn);
  return () => publishedListeners.delete(fn);
}

module.exports = {
  isDraftPublishing,
  enqueuePostPublish,
  enqueueProfileSave,
  retryCurrent,
  dismiss,
  snapshot,
  subscribe,
  onPublished,
};
