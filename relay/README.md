# Strand relay (strand-api.netlify.app)

A copy of what runs at https://strand-api.netlify.app: Netlify rewrites (`_redirects`)
that pass requests on to Strand's database and to the music services Strand uses,
for networks that block them. Only the hosts listed in `_redirects` are passed on.

To publish a change: drag this folder onto the strand-api project's Deploys page on
app.netlify.com (or `netlify deploy --prod --dir relay`).
