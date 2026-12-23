/* When the staff sign-in has run out, the server answers 401. Go to the sign-in page
   and come back to the same place afterwards. Used by form.js and history.js. */
window.NaloSession = {
  signInAgain() {
    location.assign(`/sign-in?again=1&next=${encodeURIComponent(location.pathname + location.search)}`);
  },
};
