import { createRouter, createWebHistory } from 'vue-router'
import { useAuth } from './stores/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    {
      path: '/',
      component: () => import('./components/AppShell.vue'),
      children: [
        { path: '', name: 'home', component: () => import('./views/HomeView.vue') },
        { path: 'profile', name: 'profile', component: () => import('./views/ProfileView.vue') },
        { path: 'spaces/:spaceId(\\d+)', name: 'space', component: () => import('./views/SpaceHome.vue'), props: true },
        // Canonical article address. The key is an opaque token (legacy numeric ids still
        // resolve); the slug is decorative and ignored when looking the page up.
        {
          path: 'pages/:key([0-9A-Za-z]{1,24})/:slug?',
          name: 'page',
          component: () => import('./views/PageView.vue'),
          props: (route) => ({ pageKey: String(route.params.key) }),
        },
        // Older links carried the space in the path; keep them working and strip the redundancy.
        {
          path: 'spaces/:spaceId(\\d+)/pages/:pageId(\\d+)/:slug?',
          name: 'legacy-page',
          redirect: (to) => ({
            name: 'page',
            params: {
              key: String(to.params.pageId),
              ...(typeof to.params.slug === 'string' && to.params.slug ? { slug: to.params.slug } : {}),
            },
            query: to.query,
            hash: to.hash,
          }),
        },
        { path: 'spaces/:spaceId(\\d+)/settings', name: 'space-settings', component: () => import('./views/SpaceSettings.vue'), props: true },
        { path: 'admin', name: 'admin', component: () => import('./views/AdminView.vue'), meta: { admin: true } },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  if (!auth.loaded) await auth.load().catch(() => {})
  if (to.meta.public) return auth.user && to.name === 'login' ? { name: 'home' } : true
  if (!auth.user) return { name: 'login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } }
  if (to.meta.admin && !auth.isAdmin) return { name: 'home' }
  return true
})

export default router
