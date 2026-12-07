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
  const download = new URL('https://drive.usercontent.google.com/download');
  download.search = new URLSearchParams({ id, export: 'download', confirm: 't' });
  const alternate = new URL('https://drive.google.com/uc');
  alternate.search = new URLSearchParams({ id, export: 'download' });
  const view = new URL(`https://drive.google.com/file/d/${id}/view`);
  if (resourceKey) {
    for (const target of [download, alternate, view]) target.searchParams.set('resourcekey', resourceKey);
  }
  return { id, sources: [download.href, alternate.href], view: view.href };
}
