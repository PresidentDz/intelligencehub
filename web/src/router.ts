import { createRouter, createWebHistory } from 'vue-router'
import { useAuth } from './stores/auth'

/** Every user-facing route lives under this prefix; API paths stay at /api. */
const WIKI = '/wiki'
const KEY = '[0-9A-Za-z]{1,24}'

function pageParams(key: string | string[], slug?: string | string[]): Record<string, string> {
  const params: Record<string, string> = { key: String(key) }
  if (typeof slug === 'string' && slug) params.slug = slug
  return params
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: `${WIKI}/login`, name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    {
      path: WIKI,
      component: () => import('./components/AppShell.vue'),
      children: [
        { path: '', name: 'home', component: () => import('./views/HomeView.vue') },
        { path: 'profile', name: 'profile', component: () => import('./views/ProfileView.vue') },
        { path: `spaces/:spaceId(${KEY})`, name: 'space', component: () => import('./views/SpaceHome.vue'), props: true },
        // Canonical article address. The key is an opaque token (legacy numeric ids still
        // resolve); the slug is decorative and ignored when looking the page up.
        {
          path: `pages/:key(${KEY})/:slug?`,
          name: 'page',
          component: () => import('./views/PageView.vue'),
          props: (route) => ({ pageKey: String(route.params.key) }),
        },
        // Older links carried the space in the path; keep them working and strip the redundancy.
        {
          path: 'spaces/:spaceId(\\d+)/pages/:pageId(\\d+)/:slug?',
          name: 'legacy-space-page',
          redirect: (to) => ({
            name: 'page',
            params: pageParams(to.params.pageId, to.params.slug),
            query: to.query,
            hash: to.hash,
          }),
        },
        { path: `spaces/:spaceId(${KEY})/settings`, name: 'space-settings', component: () => import('./views/SpaceSettings.vue'), props: true },
        { path: 'admin', name: 'admin', component: () => import('./views/AdminView.vue'), meta: { admin: true } },
        { path: 'departments', name: 'departments', component: () => import('./views/DepartmentManagementView.vue'), meta: { admin: true } },
      ],
    },
    // Legacy root URLs are redirected into the canonical /wiki tree so old links keep working.
    { path: '/', redirect: WIKI },
    { path: '/login', redirect: (to) => ({ name: 'login', query: to.query, hash: to.hash }) },
    { path: '/profile', redirect: { name: 'profile' } },
    { path: '/admin', redirect: { name: 'admin' } },
    { path: '/departments', redirect: { name: 'departments' } },
    {
      path: `/pages/:key(${KEY})/:slug?`,
      redirect: (to) => ({ name: 'page', params: pageParams(to.params.key, to.params.slug), query: to.query, hash: to.hash }),
    },
    {
      path: `/spaces/:spaceId(${KEY})/pages/:pageId(\\d+)/:slug?`,
      redirect: (to) => ({ name: 'page', params: pageParams(to.params.pageId, to.params.slug), query: to.query, hash: to.hash }),
    },
    {
      path: `/spaces/:spaceId(${KEY})/settings`,
      redirect: (to) => ({ name: 'space-settings', params: { spaceId: String(to.params.spaceId) }, query: to.query, hash: to.hash }),
    },
    {
      path: `/spaces/:spaceId(${KEY})`,
      redirect: (to) => ({ name: 'space', params: { spaceId: String(to.params.spaceId) }, query: to.query, hash: to.hash }),
    },
    { path: '/:pathMatch(.*)*', redirect: WIKI },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  if (!auth.loaded) await auth.load().catch(() => {})
  if (to.meta.public) return auth.user && to.name === 'login' ? { name: 'home' } : true
  if (!auth.user) return { name: 'login', query: to.name === 'home' ? {} : { redirect: to.fullPath } }
  if (to.meta.admin && !auth.isAdmin) return { name: 'home' }
  return true
})

export default router
