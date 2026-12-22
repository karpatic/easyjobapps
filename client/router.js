// console.log("router.js: Loaded");

// CLIENT SIDE ROUTER:
// - CALLS TO CHATGPT AND THE LOCAL INDEXEDDB-BACKED DB PIPE THROUGH HERE

import { routes } from "../shared/routes.js";
import { db } from "../shared/db.js";
import { gpt } from "../shared/gpt.js";
import { unwrapRouteResponse } from "./route_response.js";
let routeFns = Object.assign({}, db);
routeFns = Object.assign(routeFns, gpt);

// console.log('Router:Loaded:', { routes });

async function prepPost(event, fetchType) {
  let body = {};
  if (event.target) {
    event.preventDefault();
    const formData = new FormData(event.target.form);
    body = Object.fromEntries(formData);
  } else {
    //  if (fetchType != "POST_BLOB")
    body = event || {};
  }
  return { body };
}

function currentProfileId() {
  return window?.activeProfileId || window?.userData?.profileId || window?.userData?.username || 'local';
}

function currentProfileSession() {
  return Number.isInteger(window?.profileSession) ? window.profileSession : null;
}

function attachProfileContext(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  if (!body.__profileId) body.__profileId = currentProfileId();
  if (body.__profileSession === undefined) body.__profileSession = currentProfileSession();
  return body;
}

// Resolve AI credentials on the originating profile before multi-step jobs start.
async function routeToClient(route, body, lsKey) {
  // console.log('Client - Route:TO_CLIENT:' , { route, body } )
  let responseData = {status: 'error', message: 'Error Unkown'};
  let fname = route.action.split(".").pop();
  if (lsKey) body.lsKey = lsKey;
  const requestedProfileId = body.__profileId || body.profileId || currentProfileId();
  const requestedProfileSession = body.__profileSession !== undefined ? body.__profileSession : body.profileSession;
  const explicitOpenAiKey = typeof body.oaikey === 'string' ? body.oaikey : '';
  delete body.__profileId;
  delete body.__profileSession;
  delete body.__quiet;
  delete body.profileId;
  delete body.profileSession;
  let f = Object.keys(routeFns).find(fn => fn == fname);
  let fn = routeFns[f];
  if (fn) {
    body.user_id = requestedProfileId;
    if (route.action.split(".")[0] == "gpt") {
      const profile = body.__aiProfile || window.userData
      delete body.__aiProfile
      const user = (profile?.profileId || profile?.username) === requestedProfileId ? profile : null
      const ai = globalThis.FreeJobModels.connection(user, explicitOpenAiKey)
      if (!ai.ready) {
        return {
          status: 'success',
          data: {
            type: 'noGptKey',
            error: 'Choose a server model or add an OpenAI API key in Settings.',
          },
        }
      }
      // Keep credentials out of the caller's object, which may be reused or logged.
      const auth = { profileId: requestedProfileId, applySettings: user?.applySettings }
      if (!ai.local) auth.openaikey = [{ text: ai.key }]
      body = { ...body, oaikey: auth }
    }
    responseData = await fn(body);
    if (requestedProfileSession !== null && requestedProfileSession !== currentProfileSession()) {
      return { status: 'success', data: { type: 'staleProfile' } };
    }
  } else {
    console.log("Router Error: Client DNE:", { endpoint: route.endpoint, fname });
  }
  // console.log('Router:TO_CLIENT:', route.endpoint, responseData);
  return responseData;
}

window.getLS = (key) =>  {
  let returnThis = localStorage.getItem(key);
  try { return JSON.parse(returnThis); } catch (e) { return returnThis }
}

async function handleRouteLogic(event, endpoint, fetchType, lsKey) {
  // console.log('Route:LOGIC:', { event, endpoint, fetchType, lsKey });
  // fetchType : ['POST_JSON', 'GET_JSON', 'POST_BLOB']
  const method = !event || fetchType === "GET_JSON" ? "GET" : "POST";
  let body = {};
  let response = false;
  (method == "POST" || fetchType == "POST_BLOB") && ({ body } = await prepPost(event, fetchType));
  attachProfileContext(body);
  let route = routes.find(route => {
    // Replace dynamic segments like :label with a capturing group for any non-slash characters
    let temp = route.endpoint.replace(/:\w+/, '([^/]+)');
    const routeRegex = new RegExp(`^${temp}$`);
    return routeRegex.test(endpoint);
  });

  if (!route) return console.log("ERROR: Endpoint not found:", endpoint) && response

  // Clone the route, map dynamic path parts into the body, then retain the requested endpoint for logs.
  route = JSON.parse(JSON.stringify(route));
  const routeParams = route.endpoint.match(/:\w+/g) || [];
  routeParams.forEach(param => { body[param.slice(1)] = endpoint.split("/").pop() });
  route.endpoint = endpoint

  response = await routeToClient(route, body, lsKey);
  if (fetchType == "POST_BLOB") return responseData = response && await response?.blob() && responseData;
  if (response?.status !== "success") return console.error("ROUTER:ERROR:endpoint:", { endpoint, response }) && false
  return unwrapRouteResponse(response);
}

// Wrapper that calls actual ls or actual router.
async function route(event, endpoint, fetchType = false, cb = false) {
  const options = arguments[4] || {}
  const quiet = options?.quiet === true || event?.__quiet === true
  const isPostBlob = fetchType === "POST_BLOB";
  let lsKey = !isPostBlob && fetchType;
  const useLocalStorage = !event && !endpoint && typeof fetchType === "string";

  // Query
  if (!quiet) window.loading.style.display = "block";
  let responseData = useLocalStorage ? getLS(lsKey) : await handleRouteLogic(event, endpoint, fetchType, lsKey);
  if (!quiet) {
    window.loading.style.display = "none";
    showToast();
  }

  if (isPostBlob) return responseData;
  if (!responseData) return false

  if (cb) responseData = await cb(responseData);
  if (lsKey) localStorage.setItem(lsKey, typeof responseData === "string" ? responseData : JSON.stringify(responseData));
  if (lsKey) window.lskeys.push(lsKey)

  return responseData;
}
window.lskeys = [] // for logging purposes
window.logkeys = () => {
  console.log('LSKEYS:', window.lskeys)
  lskeys.map(k => console.log(k, getLS(k)))
}
// ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

function showToast(text=false) {
  const toastElement = document.getElementById("toast");
  toastElement.classList.add("show");
  text && (toastElement.innerText = text);
  setTimeout(() => {
    toastElement.classList.remove("show");
  }, 3000);
}


// ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

window.route = route
window.showToast = showToast

export { route, showToast };
