const db = require("../config/db");
const fetch = require("node-fetch");

const PACKAGES = {
  small: { qeem: 5, price: 1.5, label: "Small" },
  medium: { qeem: 10, price: 2.5, label: "Medium" },
  large: { qeem: 25, price: 5.0, label: "Large" },
  giant: { qeem: 50, price: 9.0, label: "Giant" },
};

exports.getPackages = (req, res) => {
  res.json({ success: true, packages: PACKAGES });
};

exports.createCharge = async (req, res, next) => {
  try {
    const { packageKey } = req.body;
    const pkg = PACKAGES[packageKey];
    if (!pkg)
      return res
        .status(400)
        .json({ success: false, message: "Invalid package key" });

    const [users] = await db.query(
      "SELECT id, email, username FROM users WHERE id = ?",
      [req.user.id],
    );
    const user = users[0];

    const [txn] = await db.query(
      'INSERT INTO transactions (user_id, amount, currency, qeem_added, status) VALUES (?, ?, "KWD", ?, "pending")',
      [user.id, pkg.price, pkg.qeem],
    );
    const txnId = txn.insertId;

    const tapResponse = await fetch("https://api.tap.company/v2/charges", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.TAP_SECRET_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: pkg.price,
        currency: "KWD",
        customer_initiated: true,
        save_card: false,
        description: `Seen Game Pro - ${pkg.label} Package (${pkg.qeem} Qeem)`,
        reference: { transaction: String(txnId), order: `order_${txnId}` },
        customer: { email: user.email, first_name: user.username },
        source: { id: "src_all" },
        redirect: {
          url: `${process.env.BASE_URL}/api/payment/callback?txnId=${txnId}`,
        },
        post: { url: `${process.env.BASE_URL}/api/payment/webhook` },
      }),
    });

    const charge = await tapResponse.json();
    if (!charge.transaction?.url)
      return res
        .status(500)
        .json({ success: false, message: "Tap API error", details: charge });

    await db.query("UPDATE transactions SET tap_charge_id = ? WHERE id = ?", [
      charge.id,
      txnId,
    ]);
    res.json({ success: true, checkoutUrl: charge.transaction.url, txnId });
  } catch (err) {
    next(err);
  }
};

exports.paymentCallback = async (req, res, next) => {
  try {
    const { tap_id, txnId } = req.query;

    const tapResponse = await fetch(
      `https://api.tap.company/v2/charges/${tap_id}`,
      {
        headers: { Authorization: `Bearer ${process.env.TAP_SECRET_KEY}` },
      },
    );
    const charge = await tapResponse.json();

    const [txns] = await db.query(
      'SELECT * FROM transactions WHERE id = ? AND status = "pending"',
      [txnId],
    );

    if (charge.status === "CAPTURED" && txns.length > 0) {
      const txn = txns[0];
      await db.query(
        'UPDATE transactions SET status = "success", tap_ref = ? WHERE id = ?',
        [charge.id, txnId],
      );
      await db.query(
        "UPDATE users SET qeem_balance = qeem_balance + ? WHERE id = ?",
        [txn.qeem_added, txn.user_id],
      );
      res.redirect(
        `${process.env.FRONTEND_URL}/payment/success?qeem=${txn.qeem_added}`,
      );
    } else {
      if (txns.length > 0) {
        await db.query(
          'UPDATE transactions SET status = "failed" WHERE id = ?',
          [txnId],
        );
      }
      res.redirect(`${process.env.FRONTEND_URL}/payment/failed`);
    }
  } catch (err) {
    next(err);
  }
};

exports.webhook = async (req, res) => {
  try {
    const body = req.body;
    if (body.status === "CAPTURED") {
      const txnId = parseInt(body.reference?.transaction);
      if (txnId) {
        const [txns] = await db.query(
          'SELECT * FROM transactions WHERE id = ? AND status = "pending"',
          [txnId],
        );
        if (txns.length > 0) {
          await db.query(
            'UPDATE transactions SET status = "success", tap_ref = ? WHERE id = ?',
            [body.id, txnId],
          );
          await db.query(
            "UPDATE users SET qeem_balance = qeem_balance + ? WHERE id = ?",
            [txns[0].qeem_added, txns[0].user_id],
          );
        }
      }
    }
    res.status(200).json({ received: true });
  } catch (err) {
    res.status(200).json({ received: true });
  }
};
