require('dotenv').config();
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const express = require('express');
const cors = require('cors');

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors({
    origin: ['https://service-review-a2ab2.web.app',
        'https://service-review-a2ab2.firebaseapp.com',
        'http://localhost:5176']

}));
app.use(express.json());


const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.364im.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        // await client.connect();
        // Send a ping to confirm a successful connection
        // await client.db("admin").command({ ping: 1 });
        // console.log("Pinged your deployment. You successfully connected to MongoDB!");

        const serviceCollection = client.db('ServicePortal').collection("Services")
        const reviewCollection = client.db('ServicePortal').collection("Service-Review")

        // Add a new service
        app.post('/services', async (req, res) => {
            const service = req.body;
            try {
                // Add the current date as 'addedDate'
                service.addedDate = new Date();
                const result = await serviceCollection.insertOne(service);
                res.send({ success: true, result });
            } catch (error) {
                console.error("Error adding service:", error);
                res.status(500).send({ success: false, message: "Failed to add service" });
            }
        });


        // we get the whole data

        app.get('/services', async (req, res) => {
            const cursor = serviceCollection.find();
            const result = await cursor.toArray();
            res.send(result)
        })
        //load the specific data of the services
        app.get('/services/:id', async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) }
            // console.log('thd query is', query)
            const result = await serviceCollection.findOne(query)
            // console.log('the result is', result)
            res.send(result)
        })

        app.get('/service-review', async (req, res) => {
            const email = req.query.email
            const query = { email: email }
            const result = await reviewCollection.find(query).toArray()
            // here we serviceCollection data insert  into reviewcollection data
            for (const application of result) {
                console.log(application.serviceId)
                const query1 = {
                    _id: new ObjectId(application.serviceId)
                }
                const result2 = await serviceCollection.findOne(query1)
                if (result2) {
                    application.coursetitle = result2.courseTitle
                }
                console.log(result2)
            }
            res.send(result)
        })




        // Updated the review
        app.put('/update-review/:id', async (req, res) => {
            const id = req.params.id;
            const { text, rating } = req.body;
            try {
                const result = await reviewCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { text, rating } }
                );
                if (result.modifiedCount > 0) {
                    res.send({ success: true });
                } else {
                    res.send({ success: false, message: "Failed to update review" });
                }
            } catch (error) {
                console.error("Error updating review:", error);
                res.status(500).send({ success: false, message: "Failed to update review" });
            }
        });

        // delete the review
        app.delete('/delete-review/:id', async (req, res) => {
            const id = req.params.id;
            try {
                const result = await reviewCollection.deleteOne({ _id: new ObjectId(id) });
                if (result.deletedCount > 0) {
                    res.send({ success: true });
                } else {
                    res.send({ success: false, message: "Review not found" });
                }
            } catch (error) {
                console.error("Error deleting review:", error);
                res.status(500).send({ success: false, message: "Failed to delete review" });
            }
        });

        // service deatils 1. Get Reviews for a Service
        app.get('/service-reviews', async (req, res) => {
            const { serviceId } = req.query;
            try {
                const reviews = await reviewCollection.find({ serviceId }).toArray();
                res.send(reviews);
            } catch (error) {
                console.error("Error fetching service reviews:", error);
                res.status(500).send({ success: false, message: "Failed to fetch reviews" });
            }
        });

        // Home show:- the shorted 
        // app.get('/top-rated-services', async (req, res) =>
        // Fetch top 6 services by rating shorted
        app.get('/sorted-card', async (req, res) => {
            try {
                const services = await serviceCollection
                    .find()
                    .limit(6) // Limit to 6 services
                    .toArray();

                res.send(services);
            } catch (error) {
                console.error("Error fetching top-rated services:", error);
                res.status(500).send({ success: false, message: "Failed to fetch top-rated services" });
            }
        });



        // Get all services created by the logged-in user with optional search functionality
        app.get('/my-services', async (req, res) => {
            const email = req.query.email;
            const search = req.query.search || "";
            const query = {
                userEmail: email,
                courseTitle: { $regex: search, $options: 'i' },
            };
            const services = await serviceCollection.find(query).toArray();
            res.send(services);
        });

        // Update a service by ID
        app.put('/update-service/:id', async (req, res) => {
            const id = req.params.id;
            const updatedService = req.body;

            try {
                const result = await serviceCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updatedService }
                );
                if (result.modifiedCount > 0) {
                    res.send({ success: true, message: 'Service updated successfully!' });
                } else {
                    res.send({ success: false, message: 'No changes were made.' });
                }
            } catch (error) {
                console.error("Error updating service:", error);
                res.status(500).send({ success: false, message: "Failed to update service." });
            }
        });

        // Delete a service by ID
        app.delete('/delete-service/:id', async (req, res) => {
            const id = req.params.id;
            try {
                const result = await serviceCollection.deleteOne({ _id: new ObjectId(id) });
                if (result.deletedCount > 0) {
                    res.send({ success: true, message: 'Service deleted successfully!' });
                } else {
                    res.send({ success: false, message: 'Service not found.' });
                }
            } catch (error) {
                console.error("Error deleting service:", error);
                res.status(500).send({ success: false, message: "Failed to delete service." });
            }
        });

        // service review application:-

        app.post('/service-review', async (req, res) => {
            const application = req.body
            const result = await reviewCollection.insertOne(application)
            res.send(result)
        })



    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);


// Default Route
app.get('/', (req, res) => {
    res.send("Job is falling from the sky");
});

// Server Listen
app.listen(port, () => {
    console.log(`Job server is running on port  great! ${port}`);
});

