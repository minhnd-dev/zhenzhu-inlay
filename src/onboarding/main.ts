import { mount } from 'svelte';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) {
  throw new Error('Onboarding root element #app not found');
}

mount(App, { target });
