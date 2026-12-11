import { createStore } from './store/index.js';
import { render } from './view.js';
import { formatDate } from './utils/format';
import dayjs from 'dayjs';

const store = createStore();
render(store, formatDate(dayjs()));
