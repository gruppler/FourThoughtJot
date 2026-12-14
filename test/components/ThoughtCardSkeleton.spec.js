import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSkeleton } from 'quasar'
import ThoughtCardSkeleton from 'src/components/ThoughtCardSkeleton.vue'

installQuasarPlugin()

describe('ThoughtCardSkeleton', () => {
  it("is shaped like a thought card: badge, speaker line, text, two meters and three actions", () => {
    const wrapper = mount(ThoughtCardSkeleton, { props: { width: '45%' } })
    const skeletons = wrapper.findAllComponents(QSkeleton)
    expect(skeletons.map((s) => s.props('type'))).toEqual(['QAvatar', 'text', 'text', 'text', 'text', 'text', 'rect', 'rect', 'circle', 'circle', 'circle'])
    expect(skeletons[5].props('width')).toBe('45%')
    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.attributes('data-test')).toBe('skeleton')
  })
})
