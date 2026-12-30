import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

export function useDebouncedValue(source: Ref<string>, delay = 250): Ref<string> {
  const value = ref(source.value)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(source, (next) => {
    clearTimeout(timer)
    timer = setTimeout(() => { value.value = next }, delay)
  })
  onBeforeUnmount(() => clearTimeout(timer))
  return value
}
