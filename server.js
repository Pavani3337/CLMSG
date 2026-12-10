require("dotenv").config();

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const pool = require("./db");

const app = express();

app.use(cors());
app.use(express.json());

const MAX_BOOK_LIMIT = 4;

const OTP_EXPIRY =
    Number(process.env.OTP_EXPIRY_MINUTES || 5) * 60 * 1000;

const STUDENT_AUTH_SECRET =
    process.env.STUDENT_AUTH_SECRET;

if (!STUDENT_AUTH_SECRET) {
    throw new Error(
        "STUDENT_AUTH_SECRET is missing from .env"
    );
}

// ================= AUTHENTICATION STORAGE =================

const otpStore = new Map();
const studentSessions = new Map();
const otpCooldown = new Map();

const MAX_OTP_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN = 60 * 1000;
const STUDENT_SESSION_EXPIRY = 8 * 60 * 60 * 1000;


// ================= SECURITY HELPERS =================

function hashOTP(roll, otp) {

    return crypto
        .createHmac("sha256", STUDENT_AUTH_SECRET)
        .update(roll + ":" + otp)
        .digest("hex");

}


function hashToken(token) {

    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

}


function authenticateStudent(req, res, next) {

    const authorization =
        req.headers.authorization;

    if (
        !authorization ||
        !authorization.startsWith("Bearer ")
    ) {

        return res.status(401).json({
            error: "Student login required"
        });

    }

    const token =
        authorization.substring(7);

    const tokenHash =
        hashToken(token);

    const session =
        studentSessions.get(tokenHash);

    if (!session) {

        return res.status(401).json({
            error: "Invalid or expired student session"
        });

    }

    if (Date.now() > session.expires) {

        studentSessions.delete(tokenHash);

        return res.status(401).json({
            error: "Student session expired. Please login again."
        });

    }

    req.student = {
        id: session.studentId,
        roll: session.roll,
        tokenHash: tokenHash
    };

    next();

}


// ================= HOME =================

app.get("/", (req, res) => {

    res.send("CLMSG Backend is Running");

});


// ================= TEST MYSQL =================

app.get("/api/test", async (req, res) => {

    try {

        const [rows] = await pool.query(
            "SELECT DATABASE() AS db"
        );

        res.json({
            message: "MySQL connected successfully",
            database: rows[0].db
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            message: "MySQL connection failed",
            error: error.message
        });

    }

});


// ================= GET ALL STUDENTS =================

app.get("/api/students", async (req, res) => {

    try {

        const [students] = await pool.query(
            "SELECT * FROM students WHERE is_active = TRUE"
        );

        res.json(students);

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to fetch students"
        });

    }

});


// ================= GET STUDENT BY ROLL =================

app.get("/api/students/:roll", async (req, res) => {

    try {

        const roll = req.params.roll;

        const [students] = await pool.query(
            `SELECT *
             FROM students
             WHERE roll = ?
             AND is_active = TRUE`,
            [roll]
        );

        if (students.length === 0) {

            return res.status(404).json({
                error: "Student not found"
            });

        }

        const student = students[0];

        const [issuedBooks] = await pool.query(
            `SELECT COUNT(*) AS count
             FROM book_transactions
             WHERE student_id = ?
             AND status = 'Issued'`,
            [student.id]
        );

        res.json({

            ...student,

            issuedBooks: Number(issuedBooks[0].count),

            bookLimit: MAX_BOOK_LIMIT

        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to fetch student"
        });

    }

});


// ================= ADD STUDENT =================

app.post("/api/students", async (req, res) => {

    try {

        const {
            name,
            roll,
            phone,
            branch,
            photo
        } = req.body;

        if (!name || !roll || !branch) {

            return res.status(400).json({
                error: "Name, roll and branch are required"
            });

        }

        const [result] = await pool.query(

            `INSERT INTO students
            (name, roll, phone, branch, photo)
            VALUES (?, ?, ?, ?, ?)`,

            [
                name,
                roll,
                phone || null,
                branch,
                photo || null
            ]

        );

        res.status(201).json({

            message: "Student added successfully",

            studentId: result.insertId

        });

    } catch (error) {

        console.error(error);

        if (error.code === "ER_DUP_ENTRY") {

            return res.status(409).json({
                error: "Roll number already exists"
            });

        }

        res.status(500).json({
            error: "Failed to add student"
        });

    }

});


// ================= GET ALL BOOKS =================

app.get("/api/books", async (req, res) => {

    try {

        const [books] = await pool.query(
            "SELECT * FROM books ORDER BY id DESC"
        );

        res.json(books);

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to fetch books"
        });

    }

});


// ================= GET BOOK BY SERIAL =================

app.get("/api/books/:serial", async (req, res) => {

    try {

        const serial = req.params.serial;

        const [books] = await pool.query(
            "SELECT * FROM books WHERE serial = ?",
            [serial]
        );

        if (books.length === 0) {

            return res.status(404).json({
                error: "Book not found"
            });

        }

        res.json(books[0]);

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to fetch book"
        });

    }

});


// ================= ADD BOOK =================

app.post("/api/books", async (req, res) => {

    try {

        const {
            serial,
            name,
            author,
            totalCopies
        } = req.body;

        if (!serial || !name || !totalCopies) {

            return res.status(400).json({
                error: "Serial, name and total copies are required"
            });

        }

        const [result] = await pool.query(

            `INSERT INTO books
            (serial, name, author, total_copies, available_copies)
            VALUES (?, ?, ?, ?, ?)`,

            [
                serial,
                name,
                author || null,
                totalCopies,
                totalCopies
            ]

        );

        res.status(201).json({

            message: "Book added successfully",

            bookId: result.insertId

        });

    } catch (error) {

        console.error(error);

        if (error.code === "ER_DUP_ENTRY") {

            return res.status(409).json({
                error: "Book serial already exists"
            });

        }

        res.status(500).json({
            error: "Failed to add book"
        });

    }

});


// ================= DELETE BOOK =================

app.delete("/api/books/:serial", async (req, res) => {

    try {

        const serial = req.params.serial;

        const [books] = await pool.query(

            `SELECT id, available_copies
             FROM books
             WHERE serial = ?`,

            [serial]

        );

        if (books.length === 0) {

            return res.status(404).json({
                error: "Book not found"
            });

        }

        if (books[0].available_copies === 0) {

            return res.status(400).json({
                error: "Cannot delete a book with all copies issued"
            });

        }

        await pool.query(
            "DELETE FROM books WHERE serial = ?",
            [serial]
        );

        res.json({
            message: "Book deleted successfully"
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to delete book"
        });

    }

});


// ================= ISSUE BOOK =================

app.post("/api/transactions/issue", async (req, res) => {

    const { roll, serial } = req.body;

    if (!roll || !serial) {

        return res.status(400).json({
            error: "Roll number and book serial are required"
        });

    }

    const now = new Date();

    const issueDate =
        now.getFullYear() +
        "-" +
        String(now.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(now.getDate()).padStart(2, "0");

    const due = new Date(now);
    due.setDate(due.getDate() + 15);

    const dueDate =
        due.getFullYear() +
        "-" +
        String(due.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(due.getDate()).padStart(2, "0");

    const connection = await pool.getConnection();

    try {

        await connection.beginTransaction();

        const [students] = await connection.query(

            `SELECT id, name
             FROM students
             WHERE roll = ?
             AND is_active = TRUE
             FOR UPDATE`,

            [roll]

        );

        if (students.length === 0) {

            await connection.rollback();

            return res.status(404).json({
                error: "Student not found"
            });

        }

        const student = students[0];

        const [issuedBooks] = await connection.query(

            `SELECT COUNT(*) AS count
             FROM book_transactions
             WHERE student_id = ?
             AND status = 'Issued'`,

            [student.id]

        );

        const currentIssuedCount =
            Number(issuedBooks[0].count);

        if (currentIssuedCount >= MAX_BOOK_LIMIT) {

            await connection.rollback();

            return res.status(400).json({
                error: "Book issue limit reached. A student can have a maximum of 4 books."
            });

        }

        const [books] = await connection.query(

            `SELECT id, name, author, available_copies
             FROM books
             WHERE serial = ?
             FOR UPDATE`,

            [serial]

        );

        if (books.length === 0) {

            await connection.rollback();

            return res.status(404).json({
                error: "Book not found"
            });

        }

        const book = books[0];

        if (book.available_copies <= 0) {

            await connection.rollback();

            return res.status(400).json({
                error: "Book is not available"
            });

        }

        const [activeIssue] = await connection.query(

            `SELECT id
             FROM book_transactions
             WHERE student_id = ?
             AND book_id = ?
             AND status = 'Issued'`,

            [student.id, book.id]

        );

        if (activeIssue.length > 0) {

            await connection.rollback();

            return res.status(400).json({
                error: "This student already has this book"
            });

        }

        const [result] = await connection.query(

            `INSERT INTO book_transactions
            (
                student_id,
                book_id,
                issue_date,
                due_date,
                status
            )
            VALUES (?, ?, ?, ?, 'Issued')`,

            [
                student.id,
                book.id,
                issueDate,
                dueDate
            ]

        );

        await connection.query(

            `UPDATE books
             SET available_copies = available_copies - 1
             WHERE id = ?`,

            [book.id]

        );

        await connection.query(

            `INSERT INTO library_logs
            (student_id, book_id, operation)
            VALUES (?, ?, 'Issued')`,

            [student.id, book.id]

        );

        await connection.commit();

        res.status(201).json({

            message: "Book issued successfully",

            transactionId: result.insertId,

            student: student.name,

            roll: roll,

            book: book.name,

            serial: serial,

            issueDate: issueDate,

            dueDate: dueDate,

            issuedBooks: currentIssuedCount + 1,

            bookLimit: MAX_BOOK_LIMIT

        });

    } catch (error) {

        await connection.rollback();

        console.error(error);

        res.status(500).json({
            error: "Failed to issue book"
        });

    } finally {

        connection.release();

    }

});


// ================= RETURN BOOK =================

app.post("/api/transactions/return", async (req, res) => {

    const { transactionId } = req.body;

    if (!transactionId) {

        return res.status(400).json({
            error: "Transaction ID is required"
        });

    }

    const now = new Date();

    const returnDate =
        now.getFullYear() +
        "-" +
        String(now.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(now.getDate()).padStart(2, "0");

    const connection = await pool.getConnection();

    try {

        await connection.beginTransaction();

        const [transactions] = await connection.query(

            `SELECT
                bt.id,
                bt.student_id,
                bt.book_id,
                bt.issue_date,
                bt.due_date,
                s.name AS student_name,
                s.roll,
                b.name AS book_name,
                b.serial

             FROM book_transactions bt

             JOIN students s
             ON bt.student_id = s.id

             JOIN books b
             ON bt.book_id = b.id

             WHERE bt.id = ?
             AND bt.status = 'Issued'

             FOR UPDATE`,

            [transactionId]

        );

        if (transactions.length === 0) {

            await connection.rollback();

            return res.status(404).json({
                error: "Active book transaction not found"
            });

        }

        const transaction = transactions[0];

        await connection.query(

            `UPDATE book_transactions
             SET return_date = ?,
                 status = 'Returned'
             WHERE id = ?`,

            [returnDate, transactionId]

        );

        await connection.query(

            `UPDATE books
             SET available_copies = available_copies + 1
             WHERE id = ?`,

            [transaction.book_id]

        );

        await connection.query(

            `INSERT INTO library_logs
            (student_id, book_id, operation)
            VALUES (?, ?, 'Returned')`,

            [transaction.student_id, transaction.book_id]

        );

        const [issuedBooks] = await connection.query(

            `SELECT COUNT(*) AS count
             FROM book_transactions
             WHERE student_id = ?
             AND status = 'Issued'`,

            [transaction.student_id]

        );

        const currentIssuedCount =
            Number(issuedBooks[0].count);

        await connection.commit();

        res.json({

            message: "Book returned successfully",

            transactionId: transaction.id,

            student: transaction.student_name,

            roll: transaction.roll,

            book: transaction.book_name,

            serial: transaction.serial,

            issueDate: transaction.issue_date,

            dueDate: transaction.due_date,

            returnDate: returnDate,

            status: "Returned",

            issuedBooks: currentIssuedCount,

            bookLimit: MAX_BOOK_LIMIT

        });

    } catch (error) {

        await connection.rollback();

        console.error(error);

        res.status(500).json({
            error: "Failed to return book"
        });

    } finally {

        connection.release();

    }

});


// ================= STUDENT HISTORY =================

app.get("/api/students/:roll/history", async (req, res) => {

    try {

        const roll = req.params.roll;

        const [rows] = await pool.query(

            `SELECT
                bt.id AS transaction_id,
                s.name AS student_name,
                s.roll,
                s.branch,
                b.serial,
                b.name AS book_name,
                b.author,
                bt.issue_date,
                bt.due_date,
                bt.return_date,
                bt.status

             FROM book_transactions bt

             JOIN students s
             ON bt.student_id = s.id

             JOIN books b
             ON bt.book_id = b.id

             WHERE s.roll = ?

             ORDER BY bt.id DESC`,

            [roll]

        );

        res.json(rows);

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to fetch student history"
        });

    }

});


// ================= BOOK HISTORY =================

app.get("/api/books/:serial/history", async (req, res) => {

    try {

        const serial = req.params.serial;

        const [rows] = await pool.query(

            `SELECT
                bt.id AS transaction_id,
                s.name AS student_name,
                s.roll,
                s.branch,
                b.serial,
                b.name AS book_name,
                b.author,
                bt.issue_date,
                bt.due_date,
                bt.return_date,
                bt.status

             FROM book_transactions bt

             JOIN students s
             ON bt.student_id = s.id

             JOIN books b
             ON bt.book_id = b.id

             WHERE b.serial = ?

             ORDER BY bt.id DESC`,

            [serial]

        );

        res.json(rows);

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to fetch book history"
        });

    }

});


// ================= IMPORT / UPDATE STUDENT =================

app.post("/api/students/import", async (req, res) => {

    try {

        const {
            name,
            roll,
            phone,
            branch,
            photo
        } = req.body;

        if (!name || !roll || !branch) {

            return res.status(400).json({
                error: "Name, roll and branch are required"
            });

        }

        const [existing] = await pool.query(

            "SELECT id FROM students WHERE roll = ?",

            [roll]

        );

        if (existing.length > 0) {

            await pool.query(

                `UPDATE students
                 SET name = ?,
                     phone = ?,
                     branch = ?,
                     photo = ?,
                     is_active = TRUE
                 WHERE roll = ?`,

                [
                    name,
                    phone || null,
                    branch,
                    photo || null,
                    roll
                ]

            );

            return res.json({

                message: "Student updated successfully",

                action: "updated"

            });

        }

        await pool.query(

            `INSERT INTO students
            (name, roll, phone, branch, photo)
            VALUES (?, ?, ?, ?, ?)`,

            [
                name,
                roll,
                phone || null,
                branch,
                photo || null
            ]

        );

        res.status(201).json({

            message: "Student imported successfully",

            action: "created"

        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to import student"
        });

    }

});


// ================= DELETE STUDENT =================

app.delete("/api/students/:id", async (req, res) => {

    const { id } = req.params;

    try {

        const [students] = await pool.query(

            "SELECT roll FROM students WHERE id = ?",

            [id]

        );

        if (students.length === 0) {

            return res.status(404).json({
                error: "Student not found"
            });

        }

        const roll = students[0].roll;

        await pool.query(

            `INSERT IGNORE INTO deleted_students
            (roll)
            VALUES (?)`,

            [roll]

        );

        await pool.query(

            "DELETE FROM students WHERE id = ?",

            [id]

        );

        res.json({
            message: "Student deleted successfully"
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to delete student"
        });

    }

});


// ================= CHECK DELETED STUDENT =================

app.get("/api/students/deleted/:roll", async (req, res) => {

    const { roll } = req.params;

    try {

        const [rows] = await pool.query(

            "SELECT id FROM deleted_students WHERE roll = ?",

            [roll]

        );

        if (rows.length > 0) {

            return res.json({
                deleted: true
            });

        }

        res.status(404).json({
            deleted: false
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to check deleted student"
        });

    }

});


// ================= LIBRARY REPORT =================

app.get("/api/reports/library", async (req, res) => {

    try {

        const { from, to } = req.query;

        if (!from || !to) {

            return res.status(400).json({
                error: "From and to dates are required"
            });

        }

        const [logs] = await pool.query(

            `SELECT
                ll.id,
                DATE(ll.operation_date) AS date,
                ll.operation,
                s.name AS student_name,
                s.roll,
                s.branch,
                b.serial,
                b.name AS book_name,
                b.author,

                (
                    SELECT COUNT(*)
                    FROM book_transactions bt2
                    WHERE bt2.student_id = s.id
                    AND bt2.status = 'Issued'
                ) AS current_issued_books,

                ? AS book_issue_limit

             FROM library_logs ll

             LEFT JOIN students s
             ON ll.student_id = s.id

             LEFT JOIN books b
             ON ll.book_id = b.id

             WHERE DATE(ll.operation_date)
             BETWEEN ? AND ?

             ORDER BY ll.operation_date DESC`,

            [
                MAX_BOOK_LIMIT,
                from,
                to
            ]

        );

        res.json({

            from: from,

            to: to,

            total: logs.length,

            logs: logs

        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Failed to generate report"
        });

    }

});



// ================= STUDENT SEND OTP =================

app.post("/api/student/send-otp", async (req, res) => {

    try {

        const { roll, phone } = req.body;

        if (!roll || !phone) {

            return res.status(400).json({
                error: "Roll number and phone number are required"
            });

        }

        // Check resend cooldown

        const lastRequest = otpCooldown.get(roll);

        if (
            lastRequest &&
            Date.now() - lastRequest < OTP_RESEND_COOLDOWN
        ) {

            const remaining = Math.ceil(
                (OTP_RESEND_COOLDOWN -
                (Date.now() - lastRequest)) / 1000
            );

            return res.status(429).json({

                error: `Please wait ${remaining} seconds before requesting another OTP`

            });

        }

        // Verify student details

        const [students] = await pool.query(

            `SELECT id, name, roll, phone, branch
             FROM students
             WHERE roll = ?
             AND phone = ?
             AND is_active = TRUE`,

            [roll, phone]

        );

        if (students.length === 0) {

            return res.status(404).json({

                error: "Invalid roll number or registered phone number"

            });

        }

        const student = students[0];

        // Generate six-digit OTP

        const otp = crypto.randomInt(
            100000,
            1000000
        ).toString();

        // Store hashed OTP

        otpStore.set(roll, {

            otpHash: hashOTP(roll, otp),

            studentId: student.id,

            roll: student.roll,

            expiresAt: Date.now() + OTP_EXPIRY,

            attempts: 0

        });

        otpCooldown.set(roll, Date.now());

        // Development-only OTP display

        if (process.env.NODE_ENV !== "production") {

            console.log("--------------------------------");

            console.log("CLMSG STUDENT OTP");

            console.log("Roll Number:", roll);

            console.log("OTP:", otp);

            console.log("Expires in:", OTP_EXPIRY / 60000, "minutes");

            console.log("--------------------------------");

        }

        res.json({

            success: true,

            message: "OTP generated successfully. Check the backend terminal during development.",

            expiresInMinutes: OTP_EXPIRY / 60000

        });

    } catch (error) {

        console.error(error);

        res.status(500).json({

            error: "Failed to generate OTP"

        });

    }

});


// ================= STUDENT VERIFY OTP =================

app.post("/api/student/verify-otp", async (req, res) => {

    try {

        const { roll, otp } = req.body;

        if (!roll || !otp) {

            return res.status(400).json({

                error: "Roll number and OTP are required"

            });

        }

        const savedOTP = otpStore.get(roll);

        if (!savedOTP) {

            return res.status(400).json({

                error: "OTP not found. Please request a new OTP."

            });

        }

        // Check expiry

        if (Date.now() > savedOTP.expiresAt) {

            otpStore.delete(roll);

            return res.status(400).json({

                error: "OTP expired. Please request a new OTP."

            });

        }

        // Check maximum attempts

        if (savedOTP.attempts >= MAX_OTP_ATTEMPTS) {

            otpStore.delete(roll);

            return res.status(429).json({

                error: "Maximum OTP attempts exceeded. Please request a new OTP."

            });

        }

        // Compare OTP hashes safely

        const submittedHash = hashOTP(roll, String(otp));

        const savedHash = savedOTP.otpHash;

        const isValid = crypto.timingSafeEqual(

            Buffer.from(submittedHash, "hex"),

            Buffer.from(savedHash, "hex")

        );

        if (!isValid) {

            savedOTP.attempts++;

            if (savedOTP.attempts >= MAX_OTP_ATTEMPTS) {

                otpStore.delete(roll);

                return res.status(429).json({

                    error: "Maximum OTP attempts exceeded. Please request a new OTP."

                });

            }

            return res.status(400).json({

                error: "Invalid OTP. Please try again.",

                attemptsRemaining:
                    MAX_OTP_ATTEMPTS - savedOTP.attempts

            });

        }

        // OTP verified successfully

        otpStore.delete(roll);

        otpCooldown.delete(roll);

        // Verify student again using saved student ID

        const [students] = await pool.query(

            `SELECT id, name, roll, phone, branch
             FROM students
             WHERE id = ?
             AND roll = ?
             AND is_active = TRUE`,

            [
                savedOTP.studentId,
                savedOTP.roll
            ]

        );

        if (students.length === 0) {

            return res.status(404).json({

                error: "Student account not found or inactive"

            });

        }

        const student = students[0];

        // Generate authentication token

        const token = crypto.randomBytes(32).toString("hex");

        const tokenHash = hashToken(token);

        studentSessions.set(tokenHash, {

            studentId: student.id,

            roll: student.roll,

            expiresAt:
                Date.now() + STUDENT_SESSION_EXPIRY

        });

        res.json({

            success: true,

            message: "Student login successful",

            token: token,

            student: {

                id: student.id,

                name: student.name,

                roll: student.roll,

                phone: student.phone,

                branch: student.branch

            }

        });

    } catch (error) {

        console.error(error);

        res.status(500).json({

            error: "OTP verification failed"

        });

    }

});


// ================= PROTECTED STUDENT DASHBOARD =================

app.get(
    "/api/student/me/dashboard",
    authenticateStudent,
    async (req, res) => {

        try {

            const [students] = await pool.query(

                `SELECT id, name, roll, phone, branch
                 FROM students
                 WHERE id = ?
                 AND is_active = TRUE`,

                [req.student.id]

            );

            if (students.length === 0) {

                return res.status(404).json({

                    error: "Student account not found"

                });

            }

            const student = students[0];

            // Fetch currently issued books

            const [issued] = await pool.query(

                `SELECT
                    bt.id AS transaction_id,
                    b.serial,
                    b.name AS book_name,
                    b.author,
                    bt.issue_date,
                    bt.due_date,
                    bt.status

                 FROM book_transactions bt

                 JOIN books b
                 ON bt.book_id = b.id

                 WHERE bt.student_id = ?
                 AND bt.status = 'Issued'

                 ORDER BY bt.id DESC`,

                [student.id]

            );

            // Fetch complete borrowing history

            const [history] = await pool.query(

                `SELECT
                    bt.id AS transaction_id,
                    b.serial,
                    b.name AS book_name,
                    b.author,
                    bt.issue_date,
                    bt.due_date,
                    bt.return_date,
                    bt.status

                 FROM book_transactions bt

                 JOIN books b
                 ON bt.book_id = b.id

                 WHERE bt.student_id = ?

                 ORDER BY bt.id DESC`,

                [student.id]

            );

            res.json({

                student: {

                    id: student.id,

                    name: student.name,

                    roll: student.roll,

                    phone: student.phone,

                    branch: student.branch

                },

                issuedBooks: issued.length,

                bookLimit: MAX_BOOK_LIMIT,

                issued: issued,

                history: history

            });

        } catch (error) {

            console.error(error);

            res.status(500).json({

                error: "Failed to load student dashboard"

            });

        }

    }
);


// ================= PROTECTED STUDENT HISTORY =================

app.get(
    "/api/student/me/history",
    authenticateStudent,
    async (req, res) => {

        try {

            const [history] = await pool.query(

                `SELECT
                    bt.id AS transaction_id,
                    s.name AS student_name,
                    s.roll,
                    s.branch,
                    b.serial,
                    b.name AS book_name,
                    b.author,
                    bt.issue_date,
                    bt.due_date,
                    bt.return_date,
                    bt.status

                 FROM book_transactions bt

                 JOIN students s
                 ON bt.student_id = s.id

                 JOIN books b
                 ON bt.book_id = b.id

                 WHERE bt.student_id = ?

                 ORDER BY bt.id DESC`,

                [req.student.id]

            );

            res.json(history);

        } catch (error) {

            console.error(error);

            res.status(500).json({

                error: "Failed to fetch student history"

            });

        }

    }
);


// ================= STUDENT LOGOUT =================

app.post(
    "/api/student/logout",
    authenticateStudent,
    async (req, res) => {

        try {

            studentSessions.delete(req.student.tokenHash);

            res.json({

                success: true,

                message: "Student logged out successfully"

            });

        } catch (error) {

            console.error(error);

            res.status(500).json({

                error: "Logout failed"

            });

        }

    }
);


// ================= SERVER START =================

const PORT = process.env.PORT || 5000;

app.listen(PORT, "0.0.0.0", () => {

    console.log("--------------------------------");

    console.log("CLMSG Backend Started");

    console.log(`Port: ${PORT}`);

    console.log(`Backend: http://10.61.33.244:${PORT}`);

    console.log("--------------------------------");

});