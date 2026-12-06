import * as migration_20260718_171014_initial from './20260718_171014_initial';
import * as migration_20260907_231050_add_product_display_order from './20260907_231050_add_product_display_order';
import * as migration_20261205_165954_add_packaging_attribute_type from './20261205_165954_add_packaging_attribute_type';

export const migrations = [
  {
    up: migration_20260718_171014_initial.up,
    down: migration_20260718_171014_initial.down,
    name: '20260718_171014_initial',
  },
  {
    up: migration_20260907_231050_add_product_display_order.up,
    down: migration_20260907_231050_add_product_display_order.down,
    name: '20260907_231050_add_product_display_order',
  },
  {
    up: migration_20261205_165954_add_packaging_attribute_type.up,
    down: migration_20261205_165954_add_packaging_attribute_type.down,
    name: '20261205_165954_add_packaging_attribute_type'
  },
];
