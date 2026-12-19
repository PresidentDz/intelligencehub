import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { setUnauthorizedHandler } from './api'
import { useAuth } from './stores/auth'
import './styles/base.css'
import './styles/editor.css'
import './styles/polish.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)

setUnauthorizedHandler(() => {
  const auth = useAuth()
  // A logout in progress has already cleared the cookie; its own navigation owns the route.
  if (auth.loggingOut || !auth.user) return
  auth.user = null
  const current = router.currentRoute.value
  if (current.name === 'login') return
  void router.replace({ name: 'login', query: { redirect: current.fullPath } }).catch(() => {})
})

app.mount('#app')
