import 'dotenv/config';
import { createApp } from './index';

// API_PORT only. PORT is Vite's, so falling back to it would put both processes
// on one port. The Vite proxy reads the same API_PORT default.
const PORT = parseInt(process.env.API_PORT ?? '3101', 10);

createApp().listen(PORT, () => {
  console.log(`MealPlanShop server listening on port ${PORT}`);
});
