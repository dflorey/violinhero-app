// An old subdomain of Crescendu (school., choir., profile., violinhero. …), now a path on www.crescendu.com
// (ONE-ORIGIN-PLAN.md). Loaded first by index.html on such a host, and by moved.html (the hub pages' old sites
// and the hero apps' old GitHub Pages sites):
// - opened: the old site's service worker taken away and the page replaced by its new address
//   (x.crescendu.com/<path>?<query>#<hash> → www.crescendu.com/x/<path>?<query>#<hash>; profile.crescendu.com/<uid>
//   → www.crescendu.com/<uid>), so links in e-mails, bookmarks and installed apps keep working;
// - framed by www with ?carry-over (instrumenthero's cr-shared/carry-over.ts): what this origin keeps in the
//   browser (localStorage, a hero app's takes waiting for an account in IndexedDB) posted to www, which keeps
//   what it hasn't got. Same-site frames share their storage, so this works in every browser.
(function () {
  var WWW = 'https://www.crescendu.com';
  var host = location.hostname;
  var label = host.split('.')[0];
  var params = new URLSearchParams(location.search);

  if (params.has('carry-over')) {
    var data = { local: {}, takes: [] };
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key !== null) data.local[key] = localStorage.getItem(key);
      }
    } catch (e) {
      // Storage refused: nothing to hand over
    }
    var send = function () {
      parent.postMessage({ type: 'crescendu-carry-over', host: host, data: data }, WWW);
    };
    // A hero app's takes waiting for an account: its IndexedDB named after the app (pending-takes.ts)
    try {
      var request = indexedDB.open(label);
      request.onupgradeneeded = function () {
        // The database didn't exist here: nothing to read
        request.transaction.abort();
      };
      request.onerror = send;
      request.onsuccess = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains('pending-takes')) {
          db.close();
          return send();
        }
        var store = db.transaction('pending-takes', 'readonly').objectStore('pending-takes');
        var cursor = store.openCursor();
        cursor.onsuccess = function () {
          var at = cursor.result;
          if (!at) {
            db.close();
            return send();
          }
          data.takes.push({ db: label, key: at.key, value: at.value });
          at.continue();
        };
        cursor.onerror = send;
      };
    } catch (e) {
      send();
    }
    return;
  }

  try {
    if (navigator.serviceWorker)
      navigator.serviceWorker.getRegistrations().then(function (all) {
        all.forEach(function (r) {
          r.unregister();
        });
      });
  } catch (e) {
    // No workers here
  }
  var path = location.pathname.replace(/\/index\.html$/, '/');
  var target;
  if (label === 'profile') target = path === '/' ? '/profile' : path;
  else if (label === 'teachers') target = '/findteacher' + path;
  else target = '/' + label + path;
  location.replace(WWW + target + location.search + location.hash);
})();
