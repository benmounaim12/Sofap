import { createApp } from 'vue';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/500.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/tenor-sans/400.css';
import './styles.css';
import App from './App.vue';
import { router } from './router.js';

createApp(App).use(router).mount('#app');
