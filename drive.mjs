export function parseDriveLink(value) {
  const input = value.trim();
  const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(input) ? input : `https://${input}`);
  if (!['https:', 'http:'].includes(url.protocol) || url.port ||
      !['drive.google.com', 'drive.usercontent.google.com', 'docs.google.com'].includes(url.hostname)) {
    throw new Error('Enter a Google Drive video link.');
  }

  const match = url.pathname.match(/^\/(?:drive\/)?(?:u\/\d+\/)?file\/(?:u\/\d+\/)?d\/([^/]+)(?:\/|$)/);
  const downloadPath = /^\/(?:drive\/)?(?:u\/\d+\/)?(?:open|uc|download|thumbnail)\/?$/.test(url.pathname);
  const id = match ? decodeURIComponent(match[1]) : downloadPath ? url.searchParams.get('id') : null;
  if (!id || !/^[\w-]+$/.test(id)) throw new Error('Enter a link to a Google Drive video file.');
  const resourceKey = url.searchParams.get('resourcekey');
  const view = new URL(`https://drive.google.com/file/d/${id}/view`);
  if (resourceKey) view.searchParams.set('resourcekey', resourceKey);
  return { id, resourceKey, view: view.href };
}

export function driveMediaUrl({ id, resourceKey }, apiKey) {
  if (apiKey) {
    const media = new URL(`https://www.googleapis.com/drive/v3/files/${id}`);
    media.search = new URLSearchParams({ alt: 'media', key: apiKey });
    return media.href;
  }

  const media = new URL('https://drive.usercontent.google.com/download');
  media.search = new URLSearchParams({ id, export: 'download', confirm: 't' });
  if (resourceKey) media.searchParams.set('resourcekey', resourceKey);
  return media.href;
}
