const db = require('../config/db');

const JOKER_COSTS = { fifty_fifty: 1, skip: 1, time: 1, reveal: 2 };

exports.useJoker = async (req, res, next) => {
  try {
    const { jokerType } = req.body;
    const cost = JOKER_COSTS[jokerType];
    if (!cost) return res.status(400).json({ success: false, message: 'Invalid joker type' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();

      const [inv] = await conn.query(
        'SELECT quantity FROM joker_inventory WHERE user_id = ? AND joker_type = ? FOR UPDATE',
        [req.user.id, jokerType]
      );

      if (inv.length > 0 && inv[0].quantity > 0) {
        await conn.query(
          'UPDATE joker_inventory SET quantity = quantity - 1 WHERE user_id = ? AND joker_type = ?',
          [req.user.id, jokerType]
        );
        await conn.commit();
        return res.json({ success: true, source: 'inventory' });
      }

      const [users] = await conn.query('SELECT qeem_balance FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (!users.length || parseFloat(users[0].qeem_balance) < cost) {
        await conn.rollback();
        return res.json({ success: false, message: 'insufficient_balance', cost });
      }

      await conn.query('UPDATE users SET qeem_balance = qeem_balance - ? WHERE id = ?', [cost, req.user.id]);
      await conn.commit();
      res.json({ success: true, source: 'balance', deducted: cost });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) { next(err); }
};

exports.getInventory = async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT joker_type, quantity FROM joker_inventory WHERE user_id = ?',
      [req.user.id]
    );
    const inventory = { fifty_fifty: 0, skip: 0, time: 0, reveal: 0 };
    rows.forEach(r => { inventory[r.joker_type] = r.quantity; });
    res.json({ success: true, inventory });
  } catch (err) { next(err); }
};

exports.buyJoker = async (req, res, next) => {
  try {
    const { jokerType } = req.body;
    const cost = JOKER_COSTS[jokerType];

    if (!cost) {
      return res.status(400).json({ success: false, message: 'Invalid joker type' });
    }

    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const [users] = await conn.query(
        'SELECT qeem_balance FROM users WHERE id = ? FOR UPDATE',
        [req.user.id],
      );

      if (!users.length || parseFloat(users[0].qeem_balance) < cost) {
        await conn.rollback();
        return res.json({ success: false, message: 'insufficient_balance', cost });
      }

      await conn.query('UPDATE users SET qeem_balance = qeem_balance - ? WHERE id = ?', [
        cost,
        req.user.id,
      ]);

      await conn.query(
        `INSERT INTO joker_inventory (user_id, joker_type, quantity)
         VALUES (?, ?, 1)
         ON DUPLICATE KEY UPDATE quantity = quantity + 1`,
        [req.user.id, jokerType],
      );

      const [inventoryRows] = await conn.query(
        'SELECT joker_type, quantity FROM joker_inventory WHERE user_id = ?',
        [req.user.id],
      );

      const inventory = { fifty_fifty: 0, skip: 0, time: 0, reveal: 0 };
      inventoryRows.forEach((row) => {
        inventory[row.joker_type] = row.quantity;
      });

      await conn.commit();

      res.json({
        success: true,
        jokerType,
        cost,
        balance: parseFloat(users[0].qeem_balance) - cost,
        inventory,
      });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
};
