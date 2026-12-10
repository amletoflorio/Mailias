<template>
  <div class="re" :class="{ 're--full': fullscreen, 're--focus': focused }" @keydown.esc="onEsc">
    <!-- ═══ TOOLBAR ═══ -->
    <div v-if="editor" class="re-toolbar" role="toolbar" @mousedown="onToolbarMouseDown">
      <div class="re-group">
        <button type="button" class="re-btn" :title="t('editor.undo') + ' (Ctrl+Z)'" :disabled="sourceMode || !editor.can().undo()" @click="run(c => c.undo())"><Icon n="undo" /></button>
        <button type="button" class="re-btn" :title="t('editor.redo') + ' (Ctrl+Shift+Z)'" :disabled="sourceMode || !editor.can().redo()" @click="run(c => c.redo())"><Icon n="redo" /></button>
      </div>

      <div class="re-group">
        <select class="re-select re-select--block" :title="t('editor.blockType')" :value="blockType" :disabled="sourceMode" @change="setBlockType($event.target.value)">
          <option value="p">{{ t('editor.paragraph') }}</option>
          <option value="h1">{{ t('editor.heading', { n: 1 }) }}</option>
          <option value="h2">{{ t('editor.heading', { n: 2 }) }}</option>
          <option value="h3">{{ t('editor.heading', { n: 3 }) }}</option>
          <option value="pre">{{ t('editor.codeBlock') }}</option>
        </select>
        <select class="re-select" :title="t('editor.fontFamily')" :value="fontFamily" :disabled="sourceMode" @change="setFontFamily($event.target.value)">
          <option value="">{{ t('editor.defaultFont') }}</option>
          <option v-for="f in FONTS" :key="f.value" :value="f.value" :style="{ fontFamily: f.value }">{{ f.label }}</option>
        </select>
        <select class="re-select re-select--size" :title="t('editor.fontSize')" :value="fontSize" :disabled="sourceMode" @change="setFontSize($event.target.value)">
          <option value="">{{ t('editor.size') }}</option>
          <option v-for="s in SIZES" :key="s" :value="`${s}px`">{{ s }}</option>
        </select>
      </div>

      <div class="re-group">
        <button v-for="b in MARKS" :key="b.name" type="button" class="re-btn" :class="{ on: isOn(b.name) }"
          :title="t(`editor.${b.name}`) + (b.kbd ? ` (${b.kbd})` : '')" :disabled="sourceMode" @click="run(b.cmd)"><Icon :n="b.icon" /></button>
      </div>

      <div class="re-group">
        <div class="re-pop-anchor">
          <button type="button" class="re-btn re-btn--color" :class="{ on: panel === 'color' }" :title="t('editor.textColor')" :disabled="sourceMode" @click="toggle('color')">
            <Icon n="type" /><span class="re-swatch-bar" :style="{ background: currentColor || 'var(--text)' }"></span>
          </button>
          <div v-if="panel === 'color'" class="re-pop re-pop--palette">
            <div class="re-palette">
              <button v-for="c in PALETTE" :key="c" type="button" class="re-swatch" :style="{ background: c }" :title="c" @click="applyColor(c)"></button>
            </div>
            <div class="re-pop-row">
              <label class="re-custom-color">
                <input type="color" :value="currentColor || '#000000'" @change="applyColor($event.target.value)" />
                {{ t('editor.custom') }}
              </label>
              <button type="button" class="re-link-btn" @click="applyColor(null)">{{ t('editor.reset') }}</button>
            </div>
          </div>
        </div>
        <div class="re-pop-anchor">
          <button type="button" class="re-btn re-btn--color" :class="{ on: panel === 'highlight' || isOn('highlight') }" :title="t('editor.highlight')" :disabled="sourceMode" @click="toggle('highlight')">
            <Icon n="highlighter" /><span class="re-swatch-bar" :style="{ background: currentHighlight || '#fde047' }"></span>
          </button>
          <div v-if="panel === 'highlight'" class="re-pop re-pop--palette">
            <div class="re-palette">
              <button v-for="c in HIGHLIGHTS" :key="c" type="button" class="re-swatch" :style="{ background: c }" :title="c" @click="applyHighlight(c)"></button>
            </div>
            <div class="re-pop-row">
              <label class="re-custom-color">
                <input type="color" :value="currentHighlight || '#fde047'" @change="applyHighlight($event.target.value)" />
                {{ t('editor.custom') }}
              </label>
              <button type="button" class="re-link-btn" @click="applyHighlight(null)">{{ t('editor.reset') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="re-group">
        <button v-for="a in ALIGNS" :key="a" type="button" class="re-btn" :class="{ on: editor.isActive({ textAlign: a }) }"
          :title="t(`editor.align_${a}`)" :disabled="sourceMode" @click="run(c => c.setTextAlign(a))"><Icon :n="`align-${a}`" /></button>
      </div>

      <div class="re-group">
        <button type="button" class="re-btn" :class="{ on: isOn('bulletList') }" :title="t('editor.bulletList') + ' (Ctrl+Shift+8)'" :disabled="sourceMode" @click="run(c => c.toggleBulletList())"><Icon n="list" /></button>
        <button type="button" class="re-btn" :class="{ on: isOn('orderedList') }" :title="t('editor.orderedList') + ' (Ctrl+Shift+7)'" :disabled="sourceMode" @click="run(c => c.toggleOrderedList())"><Icon n="list-ordered" /></button>
        <button type="button" class="re-btn" :title="t('editor.outdent') + ' (Shift+Tab)'" :disabled="sourceMode || !editor.can().liftListItem('listItem')" @click="run(c => c.liftListItem('listItem'))"><Icon n="outdent" /></button>
        <button type="button" class="re-btn" :title="t('editor.indent') + ' (Tab)'" :disabled="sourceMode || !editor.can().sinkListItem('listItem')" @click="run(c => c.sinkListItem('listItem'))"><Icon n="indent" /></button>
      </div>

      <div class="re-group">
        <button type="button" class="re-btn" :class="{ on: isOn('blockquote') }" :title="t('editor.quote') + ' (Ctrl+Shift+B)'" :disabled="sourceMode" @click="run(c => c.toggleBlockquote())"><Icon n="quote" /></button>
        <button type="button" class="re-btn" :class="{ on: isOn('codeBlock') }" :title="t('editor.codeBlock')" :disabled="sourceMode" @click="run(c => c.toggleCodeBlock())"><Icon n="code-block" /></button>
        <button type="button" class="re-btn" :title="t('editor.hr')" :disabled="sourceMode" @click="run(c => c.setHorizontalRule())"><Icon n="minus" /></button>
      </div>

      <div class="re-group">
        <div class="re-pop-anchor">
          <button type="button" class="re-btn" :class="{ on: isOn('link') || panel === 'link' }" :title="t('editor.link') + ' (Ctrl+K)'" :disabled="sourceMode" @click="openLink"><Icon n="link" /></button>
          <form v-if="panel === 'link'" class="re-pop re-pop--form" @submit.prevent="applyLink">
            <input ref="linkInput" v-model="linkUrl" class="re-input" type="text" inputmode="url" placeholder="https://…" />
            <input v-if="linkNeedsText" v-model="linkText" class="re-input" type="text" :placeholder="t('editor.linkText')" />
            <div class="re-pop-row">
              <button type="submit" class="re-mini-btn re-mini-btn--primary">{{ t('editor.apply') }}</button>
              <button v-if="isOn('link')" type="button" class="re-mini-btn" @click="removeLink">{{ t('editor.unlink') }}</button>
            </div>
          </form>
        </div>
        <div class="re-pop-anchor">
          <button type="button" class="re-btn" :class="{ on: panel === 'image' }" :title="t('editor.image')" :disabled="sourceMode" @click="toggle('image')"><Icon n="image" /></button>
          <div v-if="panel === 'image'" class="re-pop re-pop--form">
            <button type="button" class="re-mini-btn re-mini-btn--primary" @click="imageInput.click()">{{ t('editor.uploadImage') }}</button>
            <div class="re-pop-sep">{{ t('editor.or') }}</div>
            <form class="re-pop-row" @submit.prevent="insertImageUrl">
              <input v-model="imageUrl" class="re-input" type="text" inputmode="url" placeholder="https://…/image.png" />
              <button type="submit" class="re-mini-btn">OK</button>
            </form>
          </div>
          <input ref="imageInput" type="file" accept="image/*" multiple style="display:none" @change="onImagePick" />
        </div>
        <div class="re-pop-anchor">
          <button type="button" class="re-btn" :class="{ on: panel === 'table' || isOn('table') }" :title="t('editor.table')" :disabled="sourceMode" @click="toggle('table')"><Icon n="table" /></button>
          <div v-if="panel === 'table'" class="re-pop re-pop--grid" @mouseleave="gridHover = [0, 0]">
            <div class="re-grid">
              <button v-for="cell in 48" :key="cell" type="button" class="re-grid-cell"
                :class="{ on: cellRow(cell) <= gridHover[0] && cellCol(cell) <= gridHover[1] }"
                @mouseover="gridHover = [cellRow(cell), cellCol(cell)]"
                @click="insertTable(cellRow(cell), cellCol(cell))"></button>
            </div>
            <div class="re-grid-label mono">{{ gridHover[0] ? `${gridHover[0]} × ${gridHover[1]}` : t('editor.pickSize') }}</div>
          </div>
        </div>
        <button type="button" class="re-btn" :title="t('editor.emoji')" :class="{ on: panel === 'emoji' }" :disabled="sourceMode" @click="toggle('emoji')"><Icon n="smile" /></button>
      </div>

      <div class="re-group">
        <button type="button" class="re-btn" :title="t('editor.clear')" :disabled="sourceMode" @click="run(c => c.unsetAllMarks().clearNodes().unsetTextAlign())"><Icon n="eraser" /></button>
        <button type="button" class="re-btn" :class="{ on: sourceMode }" :title="t('editor.source')" @click="toggleSource"><Icon n="code-html" /></button>
        <button type="button" class="re-btn" :class="{ on: fullscreen }" :title="t(fullscreen ? 'editor.exitFullscreen' : 'editor.fullscreen')" @click="fullscreen = !fullscreen"><Icon :n="fullscreen ? 'minimize' : 'maximize'" /></button>
      </div>
    </div>

    <!-- Emoji tray (full-width so it is usable on phones) -->
    <div v-if="panel === 'emoji'" class="re-emoji" @mousedown.prevent>
      <button v-for="e in EMOJI" :key="e" type="button" class="re-emoji-btn" @click="insertText(e)">{{ e }}</button>
    </div>

    <!-- Contextual table toolbar -->
    <div v-if="editor && !sourceMode && isOn('table')" class="re-subbar" @mousedown.prevent>
      <span class="re-subbar-label mono">{{ t('editor.table') }}</span>
      <button type="button" class="re-chip" @click="run(c => c.addRowBefore())">{{ t('editor.rowAbove') }}</button>
      <button type="button" class="re-chip" @click="run(c => c.addRowAfter())">{{ t('editor.rowBelow') }}</button>
      <button type="button" class="re-chip" @click="run(c => c.addColumnBefore())">{{ t('editor.colLeft') }}</button>
      <button type="button" class="re-chip" @click="run(c => c.addColumnAfter())">{{ t('editor.colRight') }}</button>
      <button type="button" class="re-chip" @click="run(c => c.toggleHeaderRow())">{{ t('editor.headerRow') }}</button>
      <button type="button" class="re-chip" :disabled="!editor.can().mergeOrSplit()" @click="run(c => c.mergeOrSplit())">{{ t('editor.mergeSplit') }}</button>
      <button type="button" class="re-chip re-chip--danger" @click="run(c => c.deleteRow())">{{ t('editor.deleteRow') }}</button>
      <button type="button" class="re-chip re-chip--danger" @click="run(c => c.deleteColumn())">{{ t('editor.deleteCol') }}</button>
      <button type="button" class="re-chip re-chip--danger" @click="run(c => c.deleteTable())">{{ t('editor.deleteTable') }}</button>
    </div>

    <!-- Contextual image toolbar -->
    <div v-if="editor && !sourceMode && isOn('image')" class="re-subbar" @mousedown.prevent>
      <span class="re-subbar-label mono">{{ t('editor.image') }}</span>
      <button v-for="w in IMG_WIDTHS" :key="w" type="button" class="re-chip" :class="{ on: imageWidth === w }" @click="setImageWidth(w)">{{ w ? `${w}%` : t('editor.original') }}</button>
      <button type="button" class="re-chip re-chip--danger" @click="run(c => c.deleteSelection())">{{ t('editor.remove') }}</button>
    </div>

    <!-- ═══ CANVAS ═══ -->
    <div class="re-canvas" @click="onCanvasClick">
      <textarea v-show="sourceMode" v-model="sourceHtml" class="re-source mono" spellcheck="false"></textarea>
      <EditorContent v-show="!sourceMode" :editor="editor" class="re-content" />
    </div>

    <div class="re-footer mono">
      <span>{{ t('editor.words', { n: words }) }} · {{ t('editor.chars', { n: chars }) }}</span>
      <span class="re-hint">{{ t('editor.hint') }}</span>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount, h } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style'
import Highlight from '@tiptap/extension-highlight'
import TextAlign from '@tiptap/extension-text-align'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { Placeholder, CharacterCount } from '@tiptap/extensions'

const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'submit'])
const { t } = useI18n()

// ── Static config ─────────────────────────────────────────────────────────────
const FONTS = [
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
  { label: 'Trebuchet', value: '"Trebuchet MS", sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times', value: '"Times New Roman", Times, serif' },
  { label: 'Garamond', value: 'Garamond, serif' },
  { label: 'Courier', value: '"Courier New", Courier, monospace' },
]
const SIZES = [10, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40]
const ALIGNS = ['left', 'center', 'right', 'justify']
const IMG_WIDTHS = [25, 50, 75, 100, null]
const PALETTE = [
  '#000000', '#434343', '#666666', '#999999', '#cccccc', '#ffffff',
  '#b91c1c', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb',
  '#7c3aed', '#c026d3', '#db2777', '#7f1d1d', '#14532d', '#1e3a8a',
]
const HIGHLIGHTS = ['#fef08a', '#fde047', '#bbf7d0', '#a5f3fc', '#bfdbfe', '#ddd6fe', '#fbcfe8', '#fecaca', '#fed7aa', '#e5e7eb']
const EMOJI = '😀 😃 😄 😁 😆 😅 😂 🙂 😉 😊 😍 😘 😎 🤔 😐 😴 😢 😭 😡 🤯 🥳 🙏 👍 👎 👏 🙌 👋 🤝 💪 ✌️ 👌 ❤️ 🧡 💛 💚 💙 💜 🔥 ⭐ ✨ 🎉 🎁 ✅ ❌ ⚠️ ❓ ❗ 📌 📎 📅 ⏰ 📞 📧 💡 🚀 ☕ 🍕 🌍 ☀️ 🌙'.split(' ')

const MARKS = [
  { name: 'bold',        icon: 'bold',        kbd: 'Ctrl+B',       cmd: c => c.toggleBold() },
  { name: 'italic',      icon: 'italic',      kbd: 'Ctrl+I',       cmd: c => c.toggleItalic() },
  { name: 'underline',   icon: 'underline',   kbd: 'Ctrl+U',       cmd: c => c.toggleUnderline() },
  { name: 'strike',      icon: 'strike',      kbd: 'Ctrl+Shift+S', cmd: c => c.toggleStrike() },
  { name: 'subscript',   icon: 'subscript',   kbd: 'Ctrl+,',       cmd: c => c.toggleSubscript() },
  { name: 'superscript', icon: 'superscript', kbd: 'Ctrl+.',       cmd: c => c.toggleSuperscript() },
  { name: 'code',        icon: 'code',        kbd: 'Ctrl+E',       cmd: c => c.toggleCode() },
]

// ── Icons (Lucide-style strokes) ─────────────────────────────────────────────
const ICONS = {
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 15-6.7L21 13"/>',
  bold: '<path d="M6 12h9a4 4 0 0 1 0 8H6V4h8a4 4 0 0 1 0 8"/>',
  italic: '<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>',
  strike: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>',
  subscript: '<path d="m4 5 8 8"/><path d="m12 5-8 8"/><path d="M20 19h-4c0-1.5.44-2 1.5-2.5S20 15.33 20 14c0-.47-.17-.93-.48-1.29a2.11 2.11 0 0 0-2.62-.44c-.42.24-.74.62-.9 1.07"/>',
  superscript: '<path d="m4 19 8-8"/><path d="m12 19-8-8"/><path d="M20 12h-4c0-1.5.44-2 1.5-2.5S20 8.33 20 7c0-.47-.17-.93-.48-1.29a2.11 2.11 0 0 0-2.62-.44c-.42.24-.74.62-.9 1.07"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  highlighter: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  'align-left': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="15" y1="12" x2="3" y2="12"/><line x1="17" y1="18" x2="3" y2="18"/>',
  'align-center': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="17" y1="12" x2="7" y2="12"/><line x1="19" y1="18" x2="5" y2="18"/>',
  'align-right': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="12" x2="9" y2="12"/><line x1="21" y1="18" x2="7" y2="18"/>',
  'align-justify': '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>',
  list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  'list-ordered': '<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  outdent: '<polyline points="7 8 3 12 7 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="18" x2="11" y2="18"/>',
  indent: '<polyline points="3 8 7 12 3 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="18" x2="11" y2="18"/>',
  quote: '<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .01-1 1.03V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/>',
  'code-block': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m10 9-3 3 3 3"/><path d="m14 15 3-3-3-3"/>',
  minus: '<line x1="3" y1="12" x2="21" y2="12"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="12" y1="3" x2="12" y2="21"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  'code-html': '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  minimize: '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>',
}
const Icon = (p) => h('svg', {
  width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', innerHTML: ICONS[p.n] || '',
})
Icon.props = ['n']

// ── Images: downscale big photos so the email stays light ─────────────────────
const MAX_IMG_SIDE = 1400
const MAX_IMG_BYTES = 5 * 1024 * 1024

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = reject
    r.readAsDataURL(file)
  })
}

async function fileToImageSrc(file) {
  const src = await readAsDataUrl(file)
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return src
  const img = await new Promise((resolve, reject) => {
    const i = new window.Image()
    i.onload = () => resolve(i)
    i.onerror = reject
    i.src = src
  })
  const scale = Math.min(1, MAX_IMG_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  if (scale === 1 && file.size < 600 * 1024) return src
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
  return file.type === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.85)
}

async function insertImageFiles(files, pos) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    if (f.size > MAX_IMG_BYTES * 4) continue
    try {
      const src = await fileToImageSrc(f)
      const chain = editor.value.chain().focus()
      if (pos != null) chain.insertContentAt(pos, { type: 'image', attrs: { src, alt: f.name } })
      else chain.setImage({ src, alt: f.name })
      chain.run()
    } catch { /* unreadable image — ignore */ }
  }
}

// Image with a width attribute (percent) so it can be resized from the subbar
const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: el => el.style.width || el.getAttribute('width') || null,
        renderHTML: attrs => attrs.width ? { style: `width:${attrs.width}`, width: String(parseInt(attrs.width, 10)) + '%' } : {},
      },
    }
  },
}).configure({ inline: false, allowBase64: true })

// ── Editor ────────────────────────────────────────────────────────────────────
const editor = useEditor({
  content: props.modelValue || '',
  extensions: [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } },
    }),
    TextStyle, Color, FontFamily, FontSize,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    ResizableImage,
    TableKit.configure({ table: { resizable: false } }),
    Subscript, Superscript,
    Placeholder.configure({ placeholder: () => props.placeholder }),
    CharacterCount,
  ],
  editorProps: {
    attributes: { class: 're-prose', spellcheck: 'true' },
    handlePaste(view, event) {
      const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'))
      if (!files.length) return false
      event.preventDefault()
      insertImageFiles(files)
      return true
    },
    handleDrop(view, event, _slice, moved) {
      if (moved) return false
      const files = [...(event.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'))
      if (!files.length) return false
      event.preventDefault()
      const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
      insertImageFiles(files, pos)
      return true
    },
    handleKeyDown(view, event) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { emit('submit'); return true }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openLink(); return true }
      return false
    },
  },
  onUpdate: ({ editor }) => emit('update:modelValue', editor.isEmpty ? '' : editor.getHTML()),
  onFocus: () => { focused.value = true },
  onBlur: () => { focused.value = false },
})

watch(() => props.modelValue, v => {
  const ed = editor.value
  if (!ed) return
  const current = ed.isEmpty ? '' : ed.getHTML()
  if ((v || '') !== current) ed.commands.setContent(v || '', { emitUpdate: false })
  if (sourceMode.value) sourceHtml.value = v || ''
})

onBeforeUnmount(() => editor.value?.destroy())

// ── State & helpers ───────────────────────────────────────────────────────────
const focused = ref(false)
const fullscreen = ref(false)
const sourceMode = ref(false)
const sourceHtml = ref('')
const panel = ref(null)
const linkUrl = ref('')
const linkText = ref('')
const linkInput = ref(null)
const imageUrl = ref('')
const imageInput = ref(null)
const gridHover = ref([0, 0])

const isOn = (name) => !!editor.value?.isActive(name)
const run = (fn) => { fn(editor.value.chain().focus()).run(); panel.value = null }
const toggle = (name) => { panel.value = panel.value === name ? null : name }
const cellRow = (i) => Math.ceil(i / 8)
const cellCol = (i) => ((i - 1) % 8) + 1

const blockType = computed(() => {
  const ed = editor.value
  if (!ed) return 'p'
  for (const l of [1, 2, 3]) if (ed.isActive('heading', { level: l })) return `h${l}`
  if (ed.isActive('codeBlock')) return 'pre'
  return 'p'
})
const fontFamily = computed(() => editor.value?.getAttributes('textStyle').fontFamily || '')
const fontSize = computed(() => editor.value?.getAttributes('textStyle').fontSize || '')
const currentColor = computed(() => editor.value?.getAttributes('textStyle').color || '')
const currentHighlight = computed(() => editor.value?.getAttributes('highlight').color || '')
const imageWidth = computed(() => {
  const w = editor.value?.getAttributes('image').width
  return w ? parseInt(w, 10) : null
})
const chars = computed(() => editor.value?.storage.characterCount.characters() ?? 0)
const words = computed(() => editor.value?.storage.characterCount.words() ?? 0)

function setBlockType(v) {
  if (v === 'p') run(c => c.setParagraph())
  else if (v === 'pre') run(c => c.setCodeBlock())
  else run(c => c.setHeading({ level: Number(v.slice(1)) }))
}
function setFontFamily(v) { run(c => v ? c.setFontFamily(v) : c.unsetFontFamily()) }
function setFontSize(v) { run(c => v ? c.setFontSize(v) : c.unsetFontSize()) }
function applyColor(c) { run(ch => c ? ch.setColor(c) : ch.unsetColor()) }
function applyHighlight(c) { run(ch => c ? ch.setHighlight({ color: c }) : ch.unsetHighlight()) }
function insertText(s) { editor.value.chain().focus().insertContent(s).run() }
function setImageWidth(w) { run(c => c.updateAttributes('image', { width: w ? `${w}%` : null })) }

const linkNeedsText = computed(() => panel.value === 'link' && editor.value?.state.selection.empty && !isOn('link'))

function openLink() {
  if (sourceMode.value) return
  if (panel.value === 'link') { panel.value = null; return }
  editor.value.chain().focus().extendMarkRange('link').run()
  linkUrl.value = editor.value.getAttributes('link').href || ''
  linkText.value = ''
  panel.value = 'link'
  nextTick(() => linkInput.value?.focus())
}

function normalizeUrl(u) {
  u = u.trim()
  if (!u) return ''
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(u)) return `mailto:${u}`
  if (!/^(https?:|mailto:|tel:)/i.test(u)) return `https://${u}`
  return u
}

function applyLink() {
  const href = normalizeUrl(linkUrl.value)
  if (!href) return removeLink()
  const chain = editor.value.chain().focus()
  if (linkNeedsText.value) {
    const text = linkText.value.trim() || href.replace(/^mailto:/, '')
    chain.insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run()
  } else {
    chain.extendMarkRange('link').setLink({ href }).run()
  }
  panel.value = null
}
function removeLink() { run(c => c.extendMarkRange('link').unsetLink()) }

function onImagePick(e) {
  insertImageFiles([...e.target.files])
  e.target.value = ''
  panel.value = null
}
function insertImageUrl() {
  const src = imageUrl.value.trim()
  if (!/^https?:\/\//i.test(src)) return
  run(c => c.setImage({ src }))
  imageUrl.value = ''
}

function insertTable(rows, cols) {
  run(c => c.insertTable({ rows, cols, withHeaderRow: rows > 1 }))
  gridHover.value = [0, 0]
}

function toggleSource() {
  panel.value = null
  if (!sourceMode.value) {
    sourceHtml.value = editor.value.isEmpty ? '' : editor.value.getHTML()
      .replace(/(<\/(p|h[1-6]|blockquote|pre|ul|ol|li|table|tr)>)/g, '$1\n')
    sourceMode.value = true
  } else {
    editor.value.commands.setContent(sourceHtml.value, { emitUpdate: true })
    sourceMode.value = false
    nextTick(() => editor.value.commands.focus('end'))
  }
}

// Keep focus in the editor when clicking toolbar buttons (but let selects/inputs work)
function onToolbarMouseDown(e) {
  const tag = e.target.tagName
  if (tag === 'SELECT' || tag === 'INPUT' || tag === 'OPTION' || e.target.closest('.re-pop')) return
  e.preventDefault()
}

function onCanvasClick(e) {
  panel.value = null
  if (!sourceMode.value && e.target.classList.contains('re-canvas')) editor.value?.commands.focus('end')
}

function onEsc() {
  if (panel.value) panel.value = null
  else if (fullscreen.value) fullscreen.value = false
}

// Source mode edits flow back to the parent too
watch(sourceHtml, v => { if (sourceMode.value) emit('update:modelValue', v) })

// Lock page scroll while fullscreen
watch(fullscreen, v => { document.body.style.overflow = v ? 'hidden' : '' })
onBeforeUnmount(() => { document.body.style.overflow = '' })

defineExpose({ focus: () => editor.value?.commands.focus('end') })
</script>

<style scoped>
.re {
  display: flex;
  flex-direction: column;
  background: var(--surface2);
  border: 1px solid var(--border2);
  border-radius: var(--radius);
  transition: border-color var(--transition);
}
.re--focus { border-color: var(--accent); }
.re--full {
  position: fixed; inset: 0; z-index: 300;
  border-radius: 0; border: none;
  padding-bottom: var(--safe-bottom);
}

/* Toolbar */
.re-toolbar {
  position: sticky; top: 0; z-index: 5;
  display: flex; flex-wrap: wrap; gap: 4px;
  padding: 6px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  border-radius: var(--radius) var(--radius) 0 0;
}
.re--full .re-toolbar { border-radius: 0; }
.re-group {
  display: flex; align-items: center; gap: 1px;
  padding-right: 4px; margin-right: 0;
  border-right: 1px solid var(--border);
}
.re-group:last-child { border-right: none; }

.re-btn {
  position: relative;
  display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px;
  background: none; border: none; border-radius: 6px;
  color: var(--text2); cursor: pointer;
  transition: background var(--transition), color var(--transition);
}
.re-btn:hover:not(:disabled) { background: var(--surface3); color: var(--text); }
.re-btn.on { background: rgba(59,130,246,0.18); color: var(--accent); }
.re-btn:disabled { opacity: 0.35; cursor: default; }
.re-btn--color { flex-direction: column; gap: 1px; }
.re-btn--color svg { width: 14px; height: 14px; }
.re-swatch-bar { width: 16px; height: 3px; border-radius: 2px; }

.re-select {
  height: 32px; max-width: 118px;
  padding: 0 6px;
  background: var(--surface2); color: var(--text2);
  border: 1px solid var(--border); border-radius: 6px;
  font: inherit; font-size: 12px; cursor: pointer;
}
.re-select--block { max-width: 110px; }
.re-select--size { max-width: 66px; }
.re-select:focus { outline: none; border-color: var(--accent); }

/* Popovers */
.re-pop-anchor { position: relative; }
.re-pop {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 20;
  background: var(--surface2);
  border: 1px solid var(--border2);
  border-radius: var(--radius-sm);
  box-shadow: 0 10px 30px rgba(0,0,0,0.45);
  padding: 10px;
}
.re-pop--form { display: flex; flex-direction: column; gap: 8px; width: 270px; max-width: calc(100vw - 40px); }
.re-pop-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.re-pop-sep { text-align: center; font-size: 11px; color: var(--muted); }
.re-palette { display: grid; grid-template-columns: repeat(6, 24px); gap: 6px; margin-bottom: 10px; }
.re-swatch {
  width: 24px; height: 24px; border-radius: 5px; cursor: pointer;
  border: 1px solid rgba(255,255,255,0.15);
}
.re-swatch:hover { transform: scale(1.12); }
.re-custom-color { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text2); cursor: pointer; }
.re-custom-color input { width: 24px; height: 24px; border: none; padding: 0; background: none; cursor: pointer; }
.re-link-btn { background: none; border: none; color: var(--accent); font-size: 12px; cursor: pointer; }

.re-input {
  flex: 1; min-width: 0; height: 34px; padding: 0 10px;
  background: var(--bg); color: var(--text);
  border: 1px solid var(--border2); border-radius: 6px;
  font: inherit; font-size: 13px;
}
.re-input:focus { outline: none; border-color: var(--accent); }
.re-mini-btn {
  height: 32px; padding: 0 12px;
  background: var(--surface3); color: var(--text);
  border: 1px solid var(--border2); border-radius: 6px;
  font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap;
}
.re-mini-btn--primary { background: var(--accent); border-color: var(--accent); color: #fff; }

.re-grid { display: grid; grid-template-columns: repeat(8, 18px); gap: 3px; }
.re-grid-cell { width: 18px; height: 18px; border: 1px solid var(--border2); background: var(--bg); border-radius: 3px; cursor: pointer; padding: 0; }
.re-grid-cell.on { background: rgba(59,130,246,0.35); border-color: var(--accent); }
.re-grid-label { margin-top: 8px; font-size: 11px; color: var(--muted); text-align: center; }

/* Emoji tray */
.re-emoji {
  display: flex; flex-wrap: wrap; gap: 2px;
  padding: 8px; max-height: 150px; overflow-y: auto;
  background: var(--surface); border-bottom: 1px solid var(--border);
}
.re-emoji-btn { width: 34px; height: 34px; font-size: 19px; background: none; border: none; border-radius: 6px; cursor: pointer; }
.re-emoji-btn:hover { background: var(--surface3); }

/* Contextual sub toolbar */
.re-subbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  padding: 6px 8px;
  background: var(--surface); border-bottom: 1px solid var(--border);
}
.re-subbar-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-right: 4px; }
.re-chip {
  height: 26px; padding: 0 10px;
  background: var(--surface2); color: var(--text2);
  border: 1px solid var(--border2); border-radius: 13px;
  font: inherit; font-size: 11.5px; cursor: pointer;
}
.re-chip:hover:not(:disabled) { color: var(--text); border-color: var(--accent); }
.re-chip.on { color: var(--accent); border-color: var(--accent); }
.re-chip:disabled { opacity: 0.4; cursor: default; }
.re-chip--danger:hover:not(:disabled) { color: var(--red); border-color: var(--red); }

/* Canvas: white "paper" so colours look as the recipient will see them */
.re-canvas {
  flex: 1;
  min-height: 260px;
  max-height: 60vh;
  overflow-y: auto;
  background: #ffffff;
  cursor: text;
}
.re--full .re-canvas { max-height: none; }
.re-source {
  display: block; width: 100%; height: 100%; min-height: 260px;
  padding: 14px 16px; border: none; resize: vertical;
  background: #0f0f14; color: #d6d6e4;
  font-size: 12.5px; line-height: 1.6;
}
.re--full .re-source { min-height: 100%; resize: none; }
.re-source:focus { outline: none; }

.re-footer {
  display: flex; justify-content: space-between; gap: 12px;
  padding: 6px 12px;
  font-size: 10.5px; color: var(--muted);
  border-top: 1px solid var(--border);
}
.re-hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 600px) { .re-hint { display: none; } }

/* Prose — mirrors the inline styles in utils/emailHtml.js */
.re-content :deep(.re-prose) {
  min-height: 260px;
  padding: 14px 16px;
  outline: none;
  font-family: Arial, Helvetica, sans-serif;
  font-size: 14px;
  line-height: 1.55;
  color: #111;
  overflow-wrap: anywhere;
}
.re--full .re-content :deep(.re-prose) { max-width: 820px; margin: 0 auto; min-height: calc(100dvh - 140px); }
.re-content :deep(.re-prose p) { margin: 0; }
.re-content :deep(.re-prose h1) { margin: 0 0 8px; font-size: 26px; line-height: 1.25; font-weight: 700; }
.re-content :deep(.re-prose h2) { margin: 0 0 8px; font-size: 21px; line-height: 1.3; font-weight: 700; }
.re-content :deep(.re-prose h3) { margin: 0 0 6px; font-size: 17px; line-height: 1.35; font-weight: 700; }
.re-content :deep(.re-prose blockquote) { margin: 4px 0 4px 2px; padding: 2px 0 2px 12px; border-left: 3px solid #d0d0d8; color: #555; }
.re-content :deep(.re-prose pre) { margin: 6px 0; padding: 12px 14px; background: #f4f4f6; border-radius: 6px; font-family: Menlo, Consolas, monospace; font-size: 13px; white-space: pre-wrap; color: #111; }
.re-content :deep(.re-prose code) { background: #f1f1f4; padding: 1px 5px; border-radius: 4px; font-family: Menlo, Consolas, monospace; font-size: 0.92em; }
.re-content :deep(.re-prose pre code) { background: none; padding: 0; font-size: inherit; }
.re-content :deep(.re-prose ul), .re-content :deep(.re-prose ol) { margin: 4px 0; padding-left: 26px; }
.re-content :deep(.re-prose ul) { list-style: disc; }
.re-content :deep(.re-prose ol) { list-style: decimal; }
.re-content :deep(.re-prose li) { margin: 2px 0; }
.re-content :deep(.re-prose hr) { border: none; border-top: 1px solid #dcdce2; margin: 16px 0; }
.re-content :deep(.re-prose hr.ProseMirror-selectednode) { border-top-color: var(--accent); }
.re-content :deep(.re-prose a) { color: #2563eb; text-decoration: underline; cursor: text; }
.re-content :deep(.re-prose mark) { border-radius: 2px; padding: 0 1px; }
.re-content :deep(.re-prose img) { max-width: 100%; height: auto; border-radius: 2px; }
.re-content :deep(.re-prose img.ProseMirror-selectednode) { outline: 3px solid var(--accent); outline-offset: 2px; }
.re-content :deep(.re-prose table) { border-collapse: collapse; margin: 8px 0; table-layout: fixed; width: auto; }
.re-content :deep(.re-prose td), .re-content :deep(.re-prose th) { border: 1px solid #d0d0d8; padding: 6px 10px; vertical-align: top; min-width: 60px; position: relative; }
.re-content :deep(.re-prose th) { background: #f4f4f6; font-weight: 600; text-align: left; }
.re-content :deep(.re-prose .selectedCell)::after { content: ''; position: absolute; inset: 0; background: rgba(59,130,246,0.15); pointer-events: none; }
.re-content :deep(.re-prose p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left; height: 0; pointer-events: none;
  color: #9a9aaa;
}
</style>
